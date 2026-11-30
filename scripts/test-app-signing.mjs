// Signed app updates (docs/refactor/IOS-APP.md, "Signed updates"): the iPhone app takes a new web
// bundle only when its manifest carries a valid signature from the iMac's key. Covers the canonical
// form and signatures (good, bad, missing, another key, tampered), the real src/lib/appUpdates.js
// deciding what to download (a version without a signature waits), the server keeping signatures,
// and the iMac signer's checks. Network off; the tests make their own key and never read the real one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, webcrypto } from "node:crypto";
import { register } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../server/db/schema.js";
import { hashPassphrase } from "../server/auth/passphrase.js";
import { APP_BUNDLE_KEYS, bundleDigest, canonicalBundle, fromBase64, keyIdOf, signBundle, toBase64, verifyBundle } from "../shared/appBundleSignature.js";
import { isNewerVersion, timeFromVersion, versionFromTime } from "../shared/appVersion.js";
import { buildInputs, chooseVersion, cleanBuildEnv, compareManifests, keyPermissionProblems, sandboxProfile } from "./lib/app-signing.mjs";

const { subtle } = webcrypto;

for (const name of ["DATABASE_URL", "kData_DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "QSTASH_TOKEN", "VAPID_PUBLIC_KEY", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CRON_SECRET", "OPENAI_API_KEY", "APNS_KEY", "APNS_KEY_ID", "ABLY_API_KEY", "APP_ORIGINS"])
  process.env[name] = "";
const phrases = { kiriya: randomBytes(12).toString("hex"), admin: randomBytes(12).toString("hex") };
process.env.NODE_ENV = "production";
process.env.VERCEL_ENV = "production";
process.env.SITE_URL = "https://kiriya.love";
process.env.SESSION_SECRET = randomBytes(32).toString("base64url");
process.env.KIRIYA_PASSPHRASE_HASH = await hashPassphrase(phrases.kiriya);
process.env.ADMIN_PASSPHRASE_HASH = await hashPassphrase(phrases.admin);

// ---- a test key and a manifest shaped like the live one --------------------------------------------

async function makeKey() {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await subtle.exportKey("spki", pair.publicKey));
  return { privateKey: pair.privateKey, trusted: { id: await keyIdOf(spki, subtle), spki: toBase64(spki) } };
}
const key = await makeKey();
const otherKey = await makeKey();
const KEYS = [key.trusted];

const sha = (text) => Buffer.from(text).toString("hex").padEnd(64, "0").slice(0, 64);
function manifest(version = "1.20261201.93000", extra = {}) {
  const files = ["index.html", "assets/index-BKE0w8pW.js", "assets/World-CfOgxwXf.js", "app-icons/blush.png", "fonts/gaegu-latin-400.woff2"];
  return {
    version,
    minBuild: 1,
    appBuild: 2,
    commit: null,
    builtAt: "2026-12-01T09:30:05.000Z",
    files: files.length,
    manifest: files.map((file_name) => ({ file_name, file_hash: sha(file_name + version), download_url: `https://kiriya.love/${file_name}` })),
    ...extra,
  };
}
const clone = (value) => JSON.parse(JSON.stringify(value));

// ---- canonical form and signatures -----------------------------------------------------------------

test("The signed text covers version, minBuild, appBuild and each file's name and hash, in a fixed order", async () => {
  const latest = manifest();
  const shuffled = { ...clone(latest), manifest: [...latest.manifest].reverse(), builtAt: "later", commit: "abc" };
  assert.equal(canonicalBundle(shuffled), canonicalBundle(latest), "file order, builtAt and commit don't matter");
  const moved = clone(latest);
  moved.manifest[0].download_url = "https://example.com/elsewhere";
  assert.equal(canonicalBundle(moved), canonicalBundle(latest), "download_url isn't covered: the updater checks every file's hash itself");
  for (const change of [
    (m) => (m.version = "1.20261201.93001"),
    (m) => (m.minBuild = 2),
    (m) => (m.appBuild = 3),
    (m) => (m.appBuild = null),
    (m) => (m.manifest[1].file_hash = sha("evil")),
    (m) => (m.manifest[1].file_name = "assets/evil.js"),
    (m) => m.manifest.pop(),
    (m) => m.manifest.push({ file_name: "assets/extra.js", file_hash: sha("extra"), download_url: "https://kiriya.love/assets/extra.js" }),
  ]) {
    const changed = clone(latest);
    change(changed);
    assert.notEqual(canonicalBundle(changed), canonicalBundle(latest));
  }
  for (const bad of [
    (m) => (m.version = "1.2026.x"),
    (m) => (m.version = 1),
    (m) => (m.manifest[0].file_hash = "ABC"),
    (m) => (m.manifest[0].file_hash = "AB".repeat(32)),
    (m) => (m.manifest[0].file_name = "../outside.js"),
    (m) => (m.manifest[0].file_name = "/etc/passwd"),
    (m) => (m.manifest[0].file_name = "assets//x.js"),
    (m) => (m.manifest[0].file_name = "assets/a\nb.js"),
    (m) => m.manifest.push({ ...m.manifest[0] }),
    (m) => (m.manifest = []),
    (m) => (m.minBuild = -1),
  ]) {
    const odd = clone(latest);
    bad(odd);
    assert.throws(() => canonicalBundle(odd));
  }
});

test("A good signature verifies; a wrong, missing, foreign or tampered one never does", async () => {
  const latest = manifest();
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle });
  assert.equal(record.signature.length, 86, "64 raw bytes (r‖s), base64url");
  const good = await verifyBundle(latest, record, { keys: KEYS });
  assert.equal(good.ok, true);
  assert.equal(good.digest, await bundleDigest(latest, subtle));
  assert.equal(good.digest, record.digest);

  assert.deepEqual(await verifyBundle(latest, null, { keys: KEYS }), { ok: false, reason: "missing" });
  assert.deepEqual(await verifyBundle(latest, { error: "not_signed" }, { keys: KEYS }), { ok: false, reason: "format" });

  const flipped = Buffer.from(record.signature, "base64url");
  flipped[10] ^= 1;
  assert.equal((await verifyBundle(latest, { ...record, signature: flipped.toString("base64url") }, { keys: KEYS })).ok, false);
  assert.equal((await verifyBundle(latest, { ...record, signature: "not base64!" }, { keys: KEYS })).ok, false);
  assert.equal((await verifyBundle(latest, { ...record, signature: record.signature.slice(0, 40) }, { keys: KEYS })).reason, "signature");

  const foreign = await signBundle(latest, otherKey.privateKey, otherKey.trusted.id, { subtle });
  assert.equal((await verifyBundle(latest, foreign, { keys: KEYS })).reason, "key", "a key the app doesn't know");
  const impostor = await signBundle(latest, otherKey.privateKey, key.trusted.id, { subtle });
  assert.equal((await verifyBundle(latest, impostor, { keys: KEYS })).reason, "signature", "another key under the trusted key's id");

  const tampered = clone(latest);
  tampered.manifest[1].file_hash = sha("evil code");
  assert.equal((await verifyBundle(tampered, record, { keys: KEYS })).reason, "signature", "a file hash changed after signing");
  const raised = clone(latest);
  raised.minBuild = 9;
  assert.equal((await verifyBundle(raised, record, { keys: KEYS })).ok, false);
  const older = manifest("1.20261130.62422");
  assert.equal((await verifyBundle(older, record, { keys: KEYS })).reason, "version", "a signature for another version");
  const broken = { ...clone(latest), manifest: "nope" };
  assert.equal((await verifyBundle(broken, { ...record, version: broken.version }, { keys: KEYS })).reason, "manifest");
  // The app's own key list: one real P-256 key whose id matches its bytes.
  assert.equal(APP_BUNDLE_KEYS.length >= 1, true);
  for (const trusted of APP_BUNDLE_KEYS) {
    assert.equal(await keyIdOf(fromBase64(trusted.spki), subtle), trusted.id);
    await subtle.importKey("spki", fromBase64(trusted.spki), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  }
  assert.equal((await verifyBundle(latest, record)).reason, "key", "the test key isn't the app's key");
});

test("Versions come from the commit time and still sort by time", () => {
  // 25ecf55 (live 2026-11-30) was committed at 06:23:54 UTC.
  assert.equal(versionFromTime(1796019834), "1.20261130.62354");
  assert.equal(timeFromVersion("1.20261130.62354"), 1796019834);
  assert.equal(timeFromVersion("1.20261130.62422"), 1796019862);
  assert.equal(versionFromTime(Date.UTC(2026, 11, 1, 0, 0, 7) / 1000), "1.20261201.7");
  assert.equal(timeFromVersion("1.20261201.7"), Date.UTC(2026, 11, 1, 0, 0, 7) / 1000);
  for (const bad of ["dev", "1.20261301.0", "1.20261130.246000", "1.20261130.62", "2.20261130.62422", "1.20261130.062422"]) assert.equal(timeFromVersion(bad), null, bad);
  assert.equal(isNewerVersion(versionFromTime(1796019834 + 60), "1.20261130.62422"), true);
  assert.equal(isNewerVersion(versionFromTime(1796019834), "1.20261130.62422"), false, "the build-time version already live is a little later than its commit's");
});

// ---- the app: what src/lib/appUpdates.js does with a manifest ----------------------------------

register("./test-support/app-updates-hooks.mjs", import.meta.url);
globalThis.__APP_BUNDLE_VERSION__ = "1.20261130.62422";
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

function fakeUpdater(bundles = []) {
  const calls = { list: 0, download: [], next: [] };
  let n = 0;
  return {
    calls,
    bundles,
    list: async () => {
      calls.list += 1;
      return { bundles: bundles.map((b) => ({ ...b })) };
    },
    download: async (options) => {
      calls.download.push(options);
      const bundle = { id: `dl${(n += 1)}`, version: options.version, status: "pending" };
      bundles.push(bundle);
      return bundle;
    },
    next: async ({ id }) => {
      calls.next.push(id);
      return {};
    },
    notifyAppReady: async () => ({}),
  };
}

/** Serves latest.json and the signature route the way kiriya.love would, recording every request. */
function serve({ latest, record, signatureStatus = record ? 200 : 404, offline = false }) {
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/app-bundle/latest.json") return new Response(JSON.stringify(latest), { status: 200 });
    if (pathname === "/api/app-bundle/signature") {
      if (offline) throw new TypeError("Load failed");
      assert.equal(searchParams.get("version"), latest.version);
      return new Response(JSON.stringify(signatureStatus === 200 ? record : { error: "not_signed" }), { status: signatureStatus });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return seen;
}

const updates = await import("../src/lib/appUpdates.js");
let shownBuild = null;
updates.onNewerBuild((build) => (shownBuild = build));
async function check(setup) {
  const updater = fakeUpdater(setup.bundles);
  globalThis.__appUpdates = { build: setup.build ?? 2, keys: KEYS, updater };
  const seen = serve(setup);
  const result = await updates.checkForUpdate({ force: true });
  return { result, updater, seen };
}

test("App: a newer signed version downloads exactly the signed files, then switches on the next background", async () => {
  const latest = manifest("1.20261201.93000", { appBuild: 2 });
  latest.manifest[0].cache_hint = "the server added this";
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle });
  const { result, updater, seen } = await check({ latest, record });
  assert.equal(result, "1.20261201.93000");
  assert.equal(seen[1], "https://kiriya.love/api/app-bundle/signature?version=1.20261201.93000");
  assert.equal(updater.calls.download.length, 1);
  const sent = updater.calls.download[0];
  assert.equal(sent.version, latest.version);
  assert.deepEqual(sent.manifest, latest.manifest.map(({ file_name, file_hash, download_url }) => ({ file_name, file_hash, download_url })), "only name, hash and URL reach the updater");
  assert.deepEqual(updater.calls.next, ["dl1"]);
});

test("App: a version without a signature waits: nothing is downloaded or switched", async () => {
  const latest = manifest("1.20261201.94000", { appBuild: 5 });
  const { result, updater } = await check({ latest, record: null });
  assert.equal(result, null);
  assert.equal(updater.calls.list, 0);
  assert.equal(updater.calls.download.length, 0);
  assert.equal(updater.calls.next.length, 0);
  assert.equal(shownBuild, null, "an unsigned appBuild doesn't show the reinstall note either");

  // Offline signature route, a junk answer, a signature from another key: the same.
  const record = await signBundle(latest, otherKey.privateKey, otherKey.trusted.id, { subtle });
  for (const setup of [{ latest, record: null, offline: true }, { latest, record: { hello: 1 }, signatureStatus: 200 }, { latest, record }]) {
    const outcome = await check(setup);
    assert.equal(outcome.result, null);
    assert.equal(outcome.updater.calls.download.length + outcome.updater.calls.next.length, 0);
  }
});

test("App: a tampered manifest under a real signature waits too", async () => {
  const latest = manifest("1.20261201.95000");
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle });
  for (const tamper of [
    (m) => (m.manifest[1].file_hash = sha("evil")),
    (m) => m.manifest.push({ file_name: "assets/evil.js", file_hash: sha("evil"), download_url: "https://kiriya.love/assets/evil.js" }),
    (m) => (m.minBuild = 0),
    (m) => (m.appBuild = 99),
    (m) => (m.version = "1.20261201.95001"),
  ]) {
    const served = clone(latest);
    tamper(served);
    const { result, updater } = await check({ latest: served, record: { ...record, version: served.version } });
    assert.equal(result, null);
    assert.equal(updater.calls.download.length + updater.calls.next.length, 0);
  }
  assert.equal(shownBuild, null);
});

test("App: a signed appBuild shows the reinstall note; signed but not newer doesn't download", async () => {
  const latest = manifest("1.20261130.62422", { appBuild: 3 });
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle });
  const { result, updater } = await check({ latest, record });
  assert.equal(result, null, "the same version the app runs");
  assert.equal(updater.calls.download.length, 0);
  assert.equal(shownBuild, 3, "the note now offers build 3");
  const back = manifest("1.20261130.62422", { appBuild: 2 });
  await check({ latest: back, record: await signBundle(back, key.privateKey, key.trusted.id, { subtle }) });
  assert.equal(shownBuild, null);
});

test("App: a bundle it didn't verify itself is never reused, even with the signed version's name", async () => {
  const latest = manifest("1.20261201.96000");
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle });
  // Something else (an iframe can reach the native updater) downloaded its own files as this version.
  const planted = [{ id: "planted", version: latest.version, status: "pending" }];
  const first = await check({ latest, record, bundles: planted });
  assert.equal(first.updater.calls.download.length, 1, "downloads the signed files instead");
  assert.deepEqual(first.updater.calls.next, ["dl1"]);
  assert.equal(first.updater.calls.next.includes("planted"), false);
  // Next check: its own verified download is reused, without downloading again.
  const second = await check({ latest, record, bundles: first.updater.bundles });
  assert.equal(second.updater.calls.download.length, 0);
  assert.deepEqual(second.updater.calls.next, ["dl1"]);
  assert.match(store.get("kiriya:verified-bundles"), /"dl1"/);
  // An errored copy isn't reused either.
  const errored = await check({ latest, record, bundles: [{ id: "dl1", version: latest.version, status: "error" }] });
  assert.equal(errored.updater.calls.download.length, 1);
});

test("App: native code too old for a signed version (minBuild) waits for the reinstall", async () => {
  const latest = manifest("1.20261201.97000", { minBuild: 3, appBuild: 3 });
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle });
  const { result, updater } = await check({ latest, record, build: 2 });
  assert.equal(result, null);
  assert.equal(updater.calls.download.length, 0);
  assert.equal(shownBuild, 3);
});

// ---- the server keeps signatures ---------------------------------------------------------------

const client = new PGlite();
const db = drizzle({ client, schema });
await migrate(db, { migrationsFolder: new URL("../server/db/migrations", import.meta.url).pathname });
globalThis.__kiriyaDb = Promise.resolve({ db, driver: "pglite" });
const handlers = await import("../api/index.js");
const routes = await import("../server/routes/appBundle.js");
routes.trustedKeys.list = KEYS;

function request(route, { method = "GET", cookie, body, headers = {} } = {}) {
  const original = new URL(`/api/${route}`, "https://kiriya.love");
  const rewritten = new URL("/api", original);
  rewritten.search = original.search;
  rewritten.searchParams.set("__route", original.pathname.slice(5));
  return handlers[method](new Request(rewritten, {
    method,
    headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json", "x-kw": "1" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}
async function unlock(role) {
  globalThis.fetch = () => {
    throw new Error("External network is disabled in these tests");
  };
  const response = await request("session/unlock", { method: "POST", body: { passphrase: phrases[role] } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}
const bundleOf = (latest) => ({ version: latest.version, minBuild: latest.minBuild, appBuild: latest.appBuild, manifest: latest.manifest.map(({ file_name, file_hash }) => ({ file_name, file_hash })) });

test("Server: only admin stores a signature, only one that verifies; anyone can read it by version", async () => {
  const admin = await unlock("admin");
  const kiriya = await unlock("kiriya");
  const latest = manifest("1.20261202.80000");
  const record = await signBundle(latest, key.privateKey, key.trusted.id, { subtle, commit: "a".repeat(40) });

  assert.equal((await request("app-bundle/signature?version=1.20261202.80000")).status, 404);
  assert.equal((await request("app-bundle/signature")).status, 400);
  // No login needed to store one (2026-11-30): only a signature that verifies with the app's key is kept.
  const noHeader = await handlers.PUT(new Request("https://kiriya.love/api?__route=app-bundle/signature", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ record, bundle: bundleOf(latest) }) }));
  assert.equal(noHeader.status, 400, "writes need x-kw");

  const tampered = bundleOf(latest);
  tampered.manifest[0].file_hash = sha("evil");
  const refused = await request("app-bundle/signature", { method: "PUT", body: { record, bundle: tampered } });
  assert.equal(refused.status, 422, "a tampered manifest is refused, logged in or not");
  assert.equal((await request("app-bundle/signature", { method: "PUT", cookie: admin, body: { record, bundle: tampered } })).status, 422);
  const foreign = await signBundle(latest, otherKey.privateKey, otherKey.trusted.id, { subtle });
  assert.equal((await request("app-bundle/signature", { method: "PUT", cookie: kiriya, body: { record: foreign, bundle: bundleOf(latest) } })).status, 422, "another key is refused");
  assert.equal((await request("app-bundle/signature", { method: "PUT", body: { record: { ...record, digest: "0".repeat(64) }, bundle: bundleOf(latest) } })).status, 422);
  assert.equal((await request("app-bundle/signature?version=1.20261202.80000")).status, 404, "nothing refused was kept");

  const stored = await request("app-bundle/signature", { method: "PUT", body: { record, bundle: bundleOf(latest) } });
  assert.equal(stored.status, 200);
  assert.equal((await stored.json()).version, latest.version);

  const served = await request("app-bundle/signature?version=1.20261202.80000", { headers: { origin: "capacitor://localhost" } });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("access-control-allow-origin"), "capacitor://localhost");
  assert.equal(served.headers.get("cache-control"), "no-store");
  const body = await served.json();
  assert.deepEqual(body, { ...record });
  assert.equal((await verifyBundle(latest, body, { keys: KEYS })).ok, true, "what the app fetches verifies");

  // A second version is kept beside the first; re-signing a version replaces it.
  const next = manifest("1.20261202.90000");
  await request("app-bundle/signature", { method: "PUT", body: { record: await signBundle(next, key.privateKey, key.trusted.id, { subtle }), bundle: bundleOf(next) } });
  await request("app-bundle/signature", { method: "PUT", body: { record, bundle: bundleOf(latest) } });
  const list = await (await request("admin/app-bundle/signatures", { cookie: admin })).json();
  assert.deepEqual(list.records.map((r) => r.version), ["1.20261202.80000", "1.20261202.90000"]);
  assert.equal((await request("app-bundle/signature?version=1.20261202.90000")).status, 200);
});

// ---- the iMac signer's checks ------------------------------------------------------------------

test("Signer: signs only when this commit's build and kiriya.love match file for file", () => {
  const live = manifest("1.20261202.80000");
  assert.deepEqual(compareManifests(clone(live), live).problems, []);
  assert.equal(compareManifests(clone(live), live).same, live.manifest.length);
  const changed = clone(live);
  changed.manifest[2].file_hash = sha("vercel built something else");
  changed.manifest.push({ file_name: "assets/only-here.js", file_hash: sha("x") });
  changed.appBuild = 3;
  const result = compareManifests(changed, live);
  assert.equal(result.ok, false);
  assert.deepEqual(result.differ, [live.manifest[2].file_name]);
  assert.deepEqual(result.onlyLocal, ["assets/only-here.js"]);
  assert.match(result.problems.join("\n"), /appBuild: this commit builds 3, kiriya\.love has 2/);
  assert.equal(compareManifests({ ...clone(live), manifest: [] }, { ...clone(live), manifest: [] }).ok, false, "an empty build is never fine");
});

test("Signer: the version is the commit's; the live one only with --trust-live-version, and only if plausible", () => {
  const commitTime = 1796019834; // 06:23:54 UTC
  const now = commitTime + 900;
  assert.deepEqual(chooseVersion({ commitTime, liveVersion: "1.20261130.62354", now }), { ok: true, version: "1.20261130.62354", expected: "1.20261130.62354" });
  const waiting = chooseVersion({ commitTime, liveVersion: "1.20261129.172915", now });
  assert.equal(waiting.ok, false);
  assert.equal(waiting.waiting, true, "the previous deploy is still live");
  const buildTime = chooseVersion({ commitTime, liveVersion: "1.20261130.62422", now });
  assert.equal(buildTime.ok, false);
  assert.match(buildTime.problem, /--trust-live-version/);
  assert.deepEqual(chooseVersion({ commitTime, liveVersion: "1.20261130.62422", now, trustLive: true }), { ok: true, version: "1.20261130.62422", expected: "1.20261130.62354", trusted: true });
  assert.equal(chooseVersion({ commitTime, liveVersion: "1.99991231.235959", now, trustLive: true }).ok, false, "far ahead would freeze later updates");
  assert.equal(chooseVersion({ commitTime, liveVersion: "1.20261130.junk", now, trustLive: true }).ok, false);
});

test("Signer: key folder 700 and file 600; build inputs public and clean", () => {
  assert.deepEqual(keyPermissionProblems({ dirMode: 0o40700, fileMode: 0o100600 }), []);
  assert.equal(keyPermissionProblems({ dirMode: 0o40755, fileMode: 0o100600 }).length, 1);
  assert.equal(keyPermissionProblems({ dirMode: 0o40700, fileMode: 0o100644 }).length, 1);
  const vapid = `B${"x".repeat(86)}`;
  assert.deepEqual(buildInputs({ "//": "note", VITE_VAPID_PUBLIC_KEY: vapid }), { VITE_VAPID_PUBLIC_KEY: vapid });
  assert.throws(() => buildInputs({ VITE_VAPID_PUBLIC_KEY: vapid, VITE_API_ORIGIN: "http://localhost:5173" }), /VITE_API_ORIGIN/);
  assert.throws(() => buildInputs({}), /VITE_VAPID_PUBLIC_KEY/);
  process.env.VITE_API_ORIGIN = "http://stray.example";
  const env = cleanBuildEnv({ nodeBin: "/opt/node/bin", home: "/Users/someone", version: "1.20261130.62354", inputs: { VITE_VAPID_PUBLIC_KEY: vapid }, tmp: "/tmp/x" });
  delete process.env.VITE_API_ORIGIN;
  assert.equal("VITE_API_ORIGIN" in env, false, "nothing leaks in from the shell");
  assert.equal("NODE_ENV" in env, false, "npm ci must still install vite");
  assert.equal(env.KW_BUNDLE_VERSION, "1.20261130.62354");
  assert.match(env.PATH, /^\/opt\/node\/bin:/);
  assert.match(sandboxProfile("/Users/someone/.kiriya-signing"), /\(deny file-read\* file-write\* \(subpath "\/Users\/someone\/\.kiriya-signing"\)\)/);
});

test("The committed build inputs are valid and the app bundle never gets VITE_API_ORIGIN", async () => {
  const { readFile } = await import("node:fs/promises");
  const json = JSON.parse(await readFile(new URL("../mobile/app-build-env.json", import.meta.url), "utf8"));
  assert.doesNotThrow(() => buildInputs(json));
  const config = await readFile(new URL("../vite.config.js", import.meta.url), "utf8");
  assert.match(config, /KW_BUNDLE_VERSION \|\| commitVersion\(\)/);
  assert.match(config, /VERCEL_GIT_COMMIT_SHA \|\| "HEAD"/);
});
