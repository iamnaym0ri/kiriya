// Over-the-air updates for the bundled iPhone app (docs/refactor/PLAN.md 4b), with Capgo's
// open-source updater (@capgo/capacitor-updater, MPL-2.0) and no Capgo cloud: every deploy publishes
// /app-bundle/latest.json (scripts/build-app-bundle.mjs) listing each file of the site with its
// SHA-256. The app downloads only the files it doesn't already have and switches to the new version
// the next time it goes to the background, so she never sees it happen. If a new version fails to
// start, the updater rolls back by itself (notifyAppReady never came).
import { Capacitor } from "@capacitor/core";
import { API_ORIGIN, isBundledApp } from "./api.js";
import { isNewerVersion, needsReinstall } from "../../shared/appVersion.js";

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

async function update() {
  const url = `${API_ORIGIN}/app-bundle/latest.json`;
  const latest = await fetch(url, { cache: "no-store" }).then((response) => (response.ok ? response.json() : null));
  if (!latest?.version || !Array.isArray(latest.manifest)) return null;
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
  let bundle = bundles.find((item) => item.version === latest.version && item.status !== "error");
  if (!bundle) bundle = await CapacitorUpdater.download({ url, version: latest.version, manifest: latest.manifest });
  await CapacitorUpdater.next({ id: bundle.id });
  return bundle.version;
}
