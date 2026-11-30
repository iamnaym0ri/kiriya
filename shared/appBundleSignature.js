// Signed over-the-air updates for the iPhone app (docs/refactor/IOS-APP.md, "Signed updates").
// The app takes a new web bundle only when its /app-bundle/latest.json is signed with a key that
// lives only on Josh's iMac (~/.kiriya-signing/). The iMac signs after it has built the same commit
// itself and found every file identical to what Vercel serves (scripts/sign-app-bundle.mjs), so a
// hijacked Vercel, GitHub or server can withhold an update but can't change the app's code.
// No imports: the app, the server, the signer and the tests all load this same file. WebCrypto only
// (ECDSA P-256 with SHA-256), which the iPhone's WebKit and Node both have.

export const SIGNATURE_FORMAT = 1;
const CONTEXT = "kiriya.love app bundle v1";
const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };

/**
 * The public keys the app trusts (SPKI, base64). The private half was made on the iMac with
 * `node scripts/sign-app-bundle.mjs --init-key` and never leaves ~/.kiriya-signing/. To move to a new
 * key, add it here, deploy and sign that deploy with the old key, then sign with the new one.
 */
export const APP_BUNDLE_KEYS = Object.freeze([
  // Made on the iMac 2026-11-30.
  Object.freeze({ id: "c4a30b62f7fc109a", spki: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2Gxg3OJsx6IzpnFR7mEdM+/SHCcWUtndCCwfim6Ss425IspC3ATwy4sIX98Y2T1mAnXUNuQJ87wNx48QSRml+g==" }),
]);

const HASH = /^[0-9a-f]{64}$/;
const VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
const MAX_FILES = 20000;

function buildNumber(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error("bad build number");
  return number;
}

function fileName(name) {
  if (typeof name !== "string" || !name || name.length > 512) throw new Error("bad file name");
  // Control characters, backslashes, absolute paths and ./.. segments never come out of vite build.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(name) || name.startsWith("/")) throw new Error("bad file name");
  if (name.split("/").some((part) => part === "" || part === "." || part === "..")) throw new Error("bad file name");
  return name;
}

/**
 * The exact text that gets signed for a latest.json: the version, minBuild, appBuild and every file's
 * name and SHA-256, sorted by name. Throws for anything a real build can't produce (a missing or odd
 * version, a bad hash, a repeated file), so a strange manifest is never signed and never verifies.
 */
export function canonicalBundle(latest) {
  if (!latest || typeof latest !== "object") throw new Error("no manifest");
  const { version, manifest } = latest;
  if (typeof version !== "string" || !VERSION.test(version)) throw new Error("bad version");
  if (!Array.isArray(manifest) || !manifest.length || manifest.length > MAX_FILES) throw new Error("bad file list");
  const files = manifest.map((entry) => {
    const hash = entry?.file_hash;
    if (typeof hash !== "string" || !HASH.test(hash)) throw new Error("bad file hash");
    return [fileName(entry.file_name), hash];
  });
  files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (let i = 1; i < files.length; i += 1) if (files[i][0] === files[i - 1][0]) throw new Error("repeated file");
  return JSON.stringify([CONTEXT, version, buildNumber(latest.minBuild), buildNumber(latest.appBuild), files]);
}

const bytes = (text) => new TextEncoder().encode(text);
const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export function toBase64(data) {
  let binary = "";
  for (const byte of new Uint8Array(data)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
export function fromBase64(text) {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
const toBase64url = (data) => toBase64(data).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromBase64url(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("bad base64url");
  const plain = text.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(plain + "=".repeat((4 - (plain.length % 4)) % 4));
}

const subtleOf = (subtle) => {
  const found = subtle ?? globalThis.crypto?.subtle;
  if (!found) throw new Error("WebCrypto is unavailable");
  return found;
};

/** SHA-256 of a manifest's canonical text, as hex: what the app remembers a verified bundle by. */
export async function bundleDigest(latest, subtle) {
  return hex(await subtleOf(subtle).digest("SHA-256", bytes(canonicalBundle(latest))));
}

/** A key's id: the first 16 hex characters of the SHA-256 of its SPKI bytes. */
export async function keyIdOf(spkiBytes, subtle) {
  return hex(await subtleOf(subtle).digest("SHA-256", spkiBytes)).slice(0, 16);
}

/**
 * Signs a latest.json with an ECDSA P-256 private CryptoKey (on the iMac, or in the tests). Returns
 * the record the server stores and the app fetches from /api/app-bundle/signature?version=….
 */
export async function signBundle(latest, privateKey, keyId, { subtle, commit = null, signedAt = new Date().toISOString() } = {}) {
  const crypto = subtleOf(subtle);
  const text = canonicalBundle(latest);
  const signature = await crypto.sign(SIGN, privateKey, bytes(text));
  return {
    v: SIGNATURE_FORMAT,
    version: latest.version,
    keyId,
    digest: hex(await crypto.digest("SHA-256", bytes(text))),
    signature: toBase64url(signature),
    commit,
    signedAt,
  };
}

/**
 * Checks a signature record against a latest.json. Never throws: `{ ok: true, digest }` only when the
 * record is for this version, names a trusted key, and its signature covers exactly this manifest's
 * version, minBuild, appBuild and files; otherwise `{ ok: false, reason }`.
 */
export async function verifyBundle(latest, record, { keys = APP_BUNDLE_KEYS, subtle } = {}) {
  try {
    if (!record || typeof record !== "object") return { ok: false, reason: "missing" };
    if (record.v !== SIGNATURE_FORMAT) return { ok: false, reason: "format" };
    if (typeof latest?.version !== "string" || record.version !== latest.version) return { ok: false, reason: "version" };
    const key = keys.find((item) => item.id === record.keyId && typeof item.spki === "string");
    if (!key) return { ok: false, reason: "key" };
    let text;
    try {
      text = canonicalBundle(latest);
    } catch {
      return { ok: false, reason: "manifest" };
    }
    const signature = fromBase64url(record.signature);
    if (signature.length !== 64) return { ok: false, reason: "signature" };
    const crypto = subtleOf(subtle);
    const publicKey = await crypto.importKey("spki", fromBase64(key.spki), ALGORITHM, false, ["verify"]);
    if (!(await crypto.verify(SIGN, publicKey, signature, bytes(text)))) return { ok: false, reason: "signature" };
    return { ok: true, digest: hex(await crypto.digest("SHA-256", bytes(text))) };
  } catch {
    return { ok: false, reason: "signature" };
  }
}
