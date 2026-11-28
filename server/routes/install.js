import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db/client.js";
import { env } from "../env.js";
import { sendToSubscribers } from "../push/webpush.js";

// Ad Hoc install (2026-11-28, Josh): the app is signed for her iPhone only, so Apple needs that
// phone's device ID (UDID) first. kiriya.love/install offers /install/send-phone-id.mobileconfig, an
// Apple "Profile Service" profile: when she taps Install in Settings, iOS posts the ID here once (a
// signed plist) and nothing stays installed. We keep it in `kv` for Josh (GET /api/admin/install/
// devices), tell his phone, and send hers back to the install page. Then Josh registers the ID in his
// Apple Developer account and `ios/build.sh adhoc` builds the app for it (docs/refactor/IOS-APP.md).
export const installRoutes = new Hono();
export const installAdminRoutes = new Hono();

const KEY = "install_devices";
const KEEP = 12;
const PUSHES_PER_DAY = 6;
const UDID = /^(?:[0-9A-F]{8}-[0-9A-F]{16}|[0-9a-f]{40})$/i;

/** The requested attributes from the device's (PKCS#7-wrapped) plist, or null if it isn't one. */
export function readDeviceAttributes(bytes) {
  const text = Buffer.from(bytes).toString("latin1");
  const plist = text.match(/<plist[\s\S]*?<\/plist>/)?.[0];
  if (!plist) return null;
  const field = (name) => plist.match(new RegExp(`<key>${name}</key>\\s*<string>([^<]{1,64})</string>`))?.[1]?.trim() ?? null;
  const udid = field("UDID");
  if (!udid || !UDID.test(udid)) return null;
  const tidy = (value) => (value && /^[\w.,-]{1,32}$/.test(value) ? value : null);
  return { udid, product: tidy(field("PRODUCT")), version: tidy(field("VERSION")) };
}

async function readList(db) {
  const [row] = await db.select().from(schema.kv).where(eq(schema.kv.key, KEY));
  return { devices: [], pushes: [], ...(row?.value ?? {}) };
}

installRoutes.post("/device", async (c) => {
  const back = new URL("/install/#sent", env.siteUrl).toString();
  const size = Number(c.req.header("content-length") ?? 0);
  if (size > 64 * 1024) return c.text("Too large.", 413);
  const device = readDeviceAttributes(await c.req.arrayBuffer());
  // iOS shows the page this sends her to; a 301 is what the profile service expects.
  if (!device) return c.redirect(new URL("/install/#not-sent", env.siteUrl).toString(), 301);

  const db = await getDb();
  const now = new Date();
  const list = await readList(db);
  const known = list.devices.find((d) => d.udid.toUpperCase() === device.udid.toUpperCase());
  const devices = [{ ...device, receivedAt: now.toISOString() }, ...list.devices.filter((d) => d !== known)].slice(0, KEEP);
  const recent = list.pushes.filter((at) => now - new Date(at) < 24 * 60 * 60 * 1000);
  const tell = !known && recent.length < PUSHES_PER_DAY;
  const value = { devices, pushes: tell ? [...recent, now.toISOString()] : recent };
  await db.insert(schema.kv).values({ key: KEY, value }).onConflictDoUpdate({ target: schema.kv.key, set: { value, updatedAt: now } });

  if (tell)
    await sendToSubscribers(
      db,
      { title: "A phone sent its ID for the app ♡", body: `${device.product ?? "An iPhone"}: add it in your Apple Developer account, then the app can be built for it.`, navigate: "/world" },
      { role: "admin", ttlSeconds: 60 * 60 },
    ).catch((error) => console.error("[install] push", error.name));
  return c.redirect(back, 301);
});

installAdminRoutes.get("/devices", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const { devices } = await readList(await getDb());
  return c.json({ devices });
});
