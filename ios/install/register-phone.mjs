#!/usr/bin/env node
// Registers an iPhone's device ID (UDID) in Josh's Apple Developer account, so the next Ad Hoc
// signing includes it (docs/refactor/IOS-APP.md, "How she gets it: Ad Hoc"). Gift day:
//
//   node ios/install/register-phone.mjs <udid> "Kiriya's iPhone"
//   ios/build.sh adhoc-resign        (about a minute), then deploy, then she taps Install
//
// Her ID arrives through kiriya.love/install (GET /api/admin/install/devices lists it). Uses the App
// Store Connect API key from ios/build.sh (~/.appstoreconnect/private_keys/AuthKey_<id>.p8, ids in
// .env.local as ASC_KEY_ID / ASC_ISSUER_ID); nothing secret is printed. Already registered: says so.
import { createPrivateKey, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const [udid, name = "iPhone"] = process.argv.slice(2);
if (!udid || !/^(?:[0-9A-F]{8}-[0-9A-F]{16}|[0-9a-f]{40})$/i.test(udid)) {
  console.error('usage: node ios/install/register-phone.mjs <udid> ["name"]');
  process.exit(64);
}

const envFile = await readFile(path.join(repo, ".env.local"), "utf8").catch(() => "");
const fromEnv = (key) => process.env[key] || envFile.match(new RegExp(`^${key}=["']?([^"'\\s]+)`, "m"))?.[1];
const keyId = fromEnv("ASC_KEY_ID");
const issuer = fromEnv("ASC_ISSUER_ID");
if (!keyId || !issuer) {
  console.error("Add ASC_KEY_ID and ASC_ISSUER_ID to .env.local (docs/refactor/IOS-APP.md).");
  process.exit(1);
}
const key = createPrivateKey(await readFile(path.join(homedir(), ".appstoreconnect/private_keys", `AuthKey_${keyId}.p8`), "utf8"));

// App Store Connect's token: ES256, at most 20 minutes.
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const unsigned = `${part({ alg: "ES256", kid: keyId, typ: "JWT" })}.${part({ iss: issuer, iat: now, exp: now + 600, aud: "appstoreconnect-v1" })}`;
const token = `${unsigned}.${sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;

async function call(route, init = {}) {
  const response = await fetch(`https://api.appstoreconnect.apple.com/v1/${route}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body.errors?.map((error) => error.detail ?? error.title).join("; ") || response.statusText;
    throw new Error(`App Store Connect ${response.status}: ${detail}`);
  }
  return body;
}

const found = await call(`devices?filter[udid]=${encodeURIComponent(udid)}&limit=1`);
const existing = found.data?.[0];
if (existing) {
  console.log(`Already registered as "${existing.attributes.name}" (${existing.attributes.status}). Next: ios/build.sh adhoc-resign`);
} else {
  const made = await call("devices", { method: "POST", body: JSON.stringify({ data: { type: "devices", attributes: { name, udid, platform: "IOS" } } }) });
  console.log(`Registered "${made.data.attributes.name}" (${made.data.attributes.model ?? "iPhone"}). Next: ios/build.sh adhoc-resign`);
}
