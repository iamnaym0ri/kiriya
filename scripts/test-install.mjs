// Ad Hoc install (server/routes/install.js): her iPhone posts its device ID from Settings, the API
// keeps it for Josh only, tells his phone once, and sends her back to kiriya.love/install.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../server/db/schema.js";
import { hashPassphrase } from "../server/auth/passphrase.js";

for (const name of ["DATABASE_URL", "kData_DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "QSTASH_TOKEN", "VAPID_PUBLIC_KEY", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CRON_SECRET", "OPENAI_API_KEY", "APNS_KEY", "APNS_KEY_ID"])
  process.env[name] = "";
const phrases = { kiriya: randomBytes(12).toString("hex"), admin: randomBytes(12).toString("hex") };
process.env.NODE_ENV = "production";
process.env.VERCEL_ENV = "production";
process.env.SITE_URL = "https://kiriya.love";
process.env.SESSION_SECRET = randomBytes(32).toString("base64url");
process.env.KIRIYA_PASSPHRASE_HASH = await hashPassphrase(phrases.kiriya);
process.env.ADMIN_PASSPHRASE_HASH = await hashPassphrase(phrases.admin);
globalThis.fetch = () => { throw new Error("External network is disabled in these tests"); };

const client = new PGlite();
const db = drizzle({ client, schema });
await migrate(db, { migrationsFolder: new URL("../server/db/migrations", import.meta.url).pathname });
globalThis.__kiriyaDb = Promise.resolve({ db, driver: "pglite" });
const handlers = await import("../api/index.js");
const { readDeviceAttributes } = await import("../server/routes/install.js");
const { needsReinstall } = await import("../shared/appVersion.js");

function request(route, { method = "GET", cookie, body, raw, headers = {} } = {}) {
  const original = new URL(`/api/${route}`, "https://kiriya.love");
  const rewritten = new URL("/api", original);
  rewritten.searchParams.set("__route", original.pathname.slice(5));
  return handlers[method](new Request(rewritten, {
    method,
    headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json", "x-kw": "1" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(raw === undefined ? {} : { body: raw }),
  }));
}
async function unlock(role) {
  const response = await request("session/unlock", { method: "POST", body: { passphrase: phrases[role] } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

// What iOS posts: the plist wrapped in a PKCS#7 signature (binary around it).
const UDID = "00008110-001A2B3C4D5E801E";
const signed = (udid = UDID) => Buffer.concat([
  Buffer.from([0x30, 0x80, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02, 0xa0, 0x80]),
  Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>PRODUCT</key><string>iPhone16,2</string>
  <key>UDID</key><string>${udid}</string>
  <key>VERSION</key><string>23A341</string>
</dict></plist>`),
  Buffer.from([0x00, 0x00, 0xa1, 0x82, 0x01, 0x22, 0xff, 0x00]),
]);

test("The device's signed plist gives its ID, model and iOS build; anything else is refused", () => {
  assert.deepEqual(readDeviceAttributes(signed()), { udid: UDID, product: "iPhone16,2", version: "23A341" });
  assert.deepEqual(readDeviceAttributes(signed("6f1c2d3e4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d")).udid, "6f1c2d3e4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d");
  assert.equal(readDeviceAttributes(Buffer.from("hello")), null);
  assert.equal(readDeviceAttributes(signed("not-a-udid")), null);
  assert.equal(readDeviceAttributes(signed("<script>")), null);
});

test("Her phone's ID is kept for Josh only, and she lands back on the install page", async () => {
  // iOS posts from Settings with none of the site's headers: no x-kw, no cookie.
  const sent = await request("install/device", { method: "POST", raw: signed(), headers: { "content-type": "application/pkcs7-signature" } });
  assert.equal(sent.status, 301);
  assert.equal(sent.headers.get("location"), "https://kiriya.love/install/#sent");

  const junk = await request("install/device", { method: "POST", raw: Buffer.from("nope") });
  assert.equal(junk.status, 301);
  assert.equal(junk.headers.get("location"), "https://kiriya.love/install/#not-sent");

  // Sending again keeps one entry, newest first.
  await request("install/device", { method: "POST", raw: signed() });
  const admin = await unlock("admin");
  const list = await request("admin/install/devices", { cookie: admin });
  assert.equal(list.status, 200);
  const { devices } = await list.json();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].udid, UDID);
  assert.equal(devices[0].product, "iPhone16,2");

  assert.equal((await request("admin/install/devices")).status, 401);
  const her = await unlock("kiriya");
  assert.equal((await request("admin/install/devices", { cookie: her })).status, 401);
});

test("The install profile points at this route, and the page offers both steps", async () => {
  const profile = await readFile(new URL("../ios/install/send-phone-id.mobileconfig", import.meta.url), "utf8");
  assert.match(profile, /<string>https:\/\/kiriya\.love\/api\/install\/device<\/string>/);
  assert.match(profile, /<string>Profile Service<\/string>/);
  // The served copy is the same profile, signed (ios/install/sign-profile.sh): a binary wrapper
  // around the exact source bytes, so Settings shows it as Verified.
  const served = await readFile(new URL("../public/install/send-phone-id.mobileconfig", import.meta.url));
  assert.equal(served[0], 0x30, "the served profile should be signed (DER), not plain XML");
  assert.ok(served.includes(Buffer.from(profile)), "re-sign with ios/install/sign-profile.sh after editing the profile");
  const page = await readFile(new URL("../public/install/index.html", import.meta.url), "utf8");
  assert.match(page, /href="\/install\/send-phone-id\.mobileconfig"/);
  assert.match(page, /itms-services:\/\/\?action=download-manifest&amp;url=https:\/\/kiriya\.love\/install\/app\/manifest\.plist/);
  const options = await readFile(new URL("../ios/ExportOptions-adhoc.plist", import.meta.url), "utf8");
  assert.match(options, /https:\/\/kiriya\.love\/install\/app\/kiriya\.ipa/);
});

test("The app offers the one-tap reinstall only when a newer build is on the install page", () => {
  assert.equal(needsReinstall({ appBuild: 2, minBuild: 1 }, "1"), 2);
  assert.equal(needsReinstall({ appBuild: 2, minBuild: 1 }, "2"), null);
  assert.equal(needsReinstall({ appBuild: 2, minBuild: 1 }, "3"), null, "a newer build than the page's never goes back");
  assert.equal(needsReinstall({ appBuild: null, minBuild: 1 }, "1"), null, "no build.json yet: nothing to offer");
  assert.equal(needsReinstall({ minBuild: 3 }, "2"), 3, "web code that needs newer native code asks too");
  assert.equal(needsReinstall({ appBuild: 4, minBuild: 3 }, "2"), 4);
  assert.equal(needsReinstall({ appBuild: 2 }, "not a number"), null);
  assert.equal(needsReinstall(null, "1"), null);
});
