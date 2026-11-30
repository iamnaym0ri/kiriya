// Over-the-air updates for the bundled iPhone app (docs/refactor/PLAN.md 4b), with Capgo's
// open-source updater (@capgo/capacitor-updater, MPL-2.0) and no Capgo cloud: every deploy publishes
// /app-bundle/latest.json (scripts/build-app-bundle.mjs) listing each file of the site with its
// SHA-256. The app downloads only the files it doesn't already have and switches to the new version
// the next time it goes to the background, so she never sees it happen. If a new version fails to
// start, the updater rolls back by itself (notifyAppReady never came).
//
// Signed updates (2026-11-30, docs/refactor/IOS-APP.md): a version is taken only when the iMac has
// signed its manifest (scripts/sign-app-bundle.mjs) with the key in shared/appBundleSignature.js.
// The signature covers the version, minBuild, appBuild and every file's name and SHA-256, and the
// updater checks each downloaded file against that SHA-256 natively before it is used. Missing,
// wrong or unreadable signature: nothing is downloaded or switched, she keeps the version she has,
// and the next check tries again.
import { Capacitor } from "@capacitor/core";
import { API_ORIGIN, isBundledApp } from "./api.js";
import { isNewerVersion, needsReinstall } from "../../shared/appVersion.js";
import { verifyBundle } from "../../shared/appBundleSignature.js";

/* global __APP_BUNDLE_VERSION__ */
export const BUNDLE_VERSION = typeof __APP_BUNDLE_VERSION__ === "string" ? __APP_BUNDLE_VERSION__ : "dev";
const CHECK_EVERY_MS = 10 * 60 * 1000;
let lastCheck = 0;
let running = null;

// Ad Hoc builds (docs/refactor/IOS-APP.md): changes to the app's own native parts (widgets,
// notification buttons, sounds, the icon) need a one-tap reinstall from kiriya.love/install.
// latest.json carries the newest build's number (`appBuild`); when this phone's app is older, or the
// web bundle needs newer native code (`minBuild`), the app shows a small note (NativeApp.jsx).
export const INSTALL_LINK = "itms-services://?action=download-manifest&url=https://kiriya.love/install/app/manifest.plist";
let newerBuild = null;
const buildListeners = new Set();
/** Calls `listener(build | null)` now and whenever a newer installable build is found. */
export function onNewerBuild(listener) {
  buildListeners.add(listener);
  listener(newerBuild);
  return () => buildListeners.delete(listener);
}

// Never return or await the plugin object itself (see src/lib/native.js, the note above pushModule).
const updaterModule = () => import("@capgo/capacitor-updater");
const available = () => isBundledApp && Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("CapacitorUpdater");

/** Call once, as early as possible on every launch: this version started fine. */
export async function markAppReady() {
  if (!available()) return;
  const { CapacitorUpdater } = await updaterModule();
  await CapacitorUpdater.notifyAppReady().catch(() => {});
}

export function checkForUpdate({ force = false } = {}) {
  if (!available() || running || (!force && Date.now() - lastCheck < CHECK_EVERY_MS)) return running;
  lastCheck = Date.now();
  running = update()
    .catch(() => null)
    .finally(() => {
      running = null;
    });
  return running;
}

// Bundles this app downloaded itself after checking the signature: bundle id → manifest digest. A
// downloaded bundle is reused only if it is listed here, never because of its version alone (an
// iframe can reach the native updater too; see docs/refactor/IOS-APP.md, Signed updates). Kept in
// memory and, so a relaunch doesn't download again, in this origin's localStorage.
const VERIFIED_KEY = "kiriya:verified-bundles";
const verifiedBundles = new Map();
function readVerified() {
  try {
    const saved = JSON.parse(localStorage.getItem(VERIFIED_KEY) || "{}");
    for (const [id, digest] of Object.entries(saved)) if (typeof digest === "string" && !verifiedBundles.has(id)) verifiedBundles.set(id, digest);
  } catch {
    // Storage unavailable: memory only.
  }
  return verifiedBundles;
}
function rememberVerified(id, digest) {
  verifiedBundles.set(id, digest);
  try {
    localStorage.setItem(VERIFIED_KEY, JSON.stringify(Object.fromEntries([...verifiedBundles].slice(-8))));
  } catch {
    // Memory only.
  }
}

/** The signature record kiriya.love keeps for `version`, or null (not signed yet, offline, junk). */
async function fetchSignature(version) {
  const url = `${API_ORIGIN}/api/app-bundle/signature?version=${encodeURIComponent(version)}`;
  return fetch(url, { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
}

async function update() {
  const url = `${API_ORIGIN}/app-bundle/latest.json`;
  const latest = await fetch(url, { cache: "no-store" }).then((response) => (response.ok ? response.json() : null));
  if (!latest?.version || !Array.isArray(latest.manifest)) return null;
  // Nothing in latest.json counts until the iMac's signature over it checks out.
  const verified = await verifyBundle(latest, await fetchSignature(latest.version));
  if (!verified.ok) return null;
  const { App } = await import("@capacitor/app");
  const { build } = await App.getInfo();
  const reinstall = needsReinstall(latest, build);
  if (reinstall !== newerBuild) {
    newerBuild = reinstall;
    buildListeners.forEach((listener) => listener(newerBuild));
  }
  if (!isNewerVersion(latest.version, BUNDLE_VERSION)) return null;
  // A version that needs newer native code waits until the new build is installed.
  if (Number(build) < Number(latest.minBuild ?? 0)) return null;
  const { CapacitorUpdater } = await updaterModule();
  const { bundles } = await CapacitorUpdater.list();
  const known = readVerified();
  let bundle = bundles.find(
    (item) => item.version === latest.version && (item.status === "pending" || item.status === "success") && known.get(item.id) === verified.digest,
  );
  if (!bundle) {
    // Exactly the signed files (name and SHA-256 are what the signature covers; the updater refuses
    // any downloaded file whose SHA-256 differs), with nothing else the server might have added.
    const manifest = latest.manifest.map(({ file_name, file_hash, download_url }) => ({ file_name, file_hash, download_url }));
    bundle = await CapacitorUpdater.download({ url, version: latest.version, manifest });
    if (!bundle?.id) return null;
    rememberVerified(bundle.id, verified.digest);
  }
  await CapacitorUpdater.next({ id: bundle.id });
  return bundle.version;
}
