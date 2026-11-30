import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "../db/client.js";
import { APP_BUNDLE_KEYS, SIGNATURE_FORMAT, verifyBundle } from "../../shared/appBundleSignature.js";

// Signed app updates (docs/refactor/IOS-APP.md, "Signed updates"). The iMac signs each deploy's
// /app-bundle/latest.json with a key only it has (scripts/sign-app-bundle.mjs) and stores the
// signature here; the app fetches it before taking an update and checks it against the public key
// in its own code (shared/appBundleSignature.js). The server only keeps and hands out signatures: it
// can't make one, so a hijacked server can hold an update back but can't change the app's code.
export const appBundleRoutes = new Hono();
export const appBundleAdminRoutes = new Hono();

const KEY = "app_bundle_signatures";
const KEEP = 20;
// The keys a stored signature must verify with: the app's own. (The tests swap in their own key;
// they never see the iMac's private key.) This check only catches mistakes early: the phones check
// every signature themselves.
export const trustedKeys = { list: APP_BUNDLE_KEYS };
const VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

const recordBody = z.object({
  v: z.literal(SIGNATURE_FORMAT),
  version: z.string().regex(VERSION),
  keyId: z.string().regex(/^[0-9a-f]{16}$/),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/),
  commit: z.string().regex(/^[0-9a-f]{40}$/).nullable().optional(),
  signedAt: z.string().max(40).optional(),
});
const putBody = z.object({
  record: recordBody,
  // The manifest it signs (from the live latest.json), so a signature that doesn't verify is refused.
  bundle: z.object({
    version: z.string().regex(VERSION),
    minBuild: z.number().int().nonnegative().nullable(),
    appBuild: z.number().int().nonnegative().nullable(),
    manifest: z.array(z.object({ file_name: z.string().min(1).max(512), file_hash: z.string().regex(/^[0-9a-f]{64}$/) })).min(1).max(20000),
  }),
});

async function readRecords(db) {
  const [row] = await db.select().from(schema.kv).where(eq(schema.kv.key, KEY));
  return Array.isArray(row?.value?.records) ? row.value.records : [];
}

// Public: the app asks before it has signed in, the same as for latest.json. Signatures aren't secret.
appBundleRoutes.get("/signature", async (c) => {
  c.header("Cache-Control", "no-store");
  const version = c.req.query("version") ?? "";
  if (!VERSION.test(version)) return c.json({ error: "bad_request", message: "Which version?" }, 400);
  const record = (await readRecords(await getDb())).find((item) => item.version === version);
  if (!record) return c.json({ error: "not_signed", message: "That version isn't signed yet." }, 404);
  return c.json(record);
});

// Storing one needs no login (Josh, 2026-11-30: the admin login expired every two days): a record is
// kept only if its signature verifies with the app's own key over the manifest it names, so only
// the iMac can make one that's accepted, and the phones check every signature themselves anyway.
// Replaying a real one only re-stores what the iMac already approved.
appBundleRoutes.put("/signature", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const parsed = putBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request", message: "That isn't a signature record." }, 400);
  const { record, bundle } = parsed.data;
  const check = await verifyBundle(bundle, record, { keys: trustedKeys.list });
  if (!check.ok || check.digest !== record.digest) {
    return c.json({ error: "bad_signature", message: `The signature doesn't verify with the app's key (${check.ok ? "digest" : check.reason}).` }, 422);
  }
  const db = await getDb();
  const now = new Date();
  const kept = { v: record.v, version: record.version, keyId: record.keyId, digest: record.digest, signature: record.signature, commit: record.commit ?? null, signedAt: record.signedAt ?? now.toISOString() };
  const records = [kept, ...(await readRecords(db)).filter((item) => item.version !== record.version)].slice(0, KEEP);
  const value = { records };
  await db.insert(schema.kv).values({ key: KEY, value }).onConflictDoUpdate({ target: schema.kv.key, set: { value, updatedAt: now } });
  return c.json({ ok: true, version: record.version, keyId: record.keyId, kept: records.length });
});

appBundleAdminRoutes.get("/signatures", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const records = await readRecords(await getDb());
  return c.json({ records: records.map(({ version, keyId, digest, commit, signedAt }) => ({ version, keyId, digest, commit, signedAt })) });
});
