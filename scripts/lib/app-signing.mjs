// The parts of scripts/sign-app-bundle.mjs that decide whether to sign, kept free of git, npm and
// the network so scripts/test-app-signing.mjs can check them.
import { timeFromVersion, versionFromTime } from "../../shared/appVersion.js";

/**
 * Compares the iMac's own build of a commit (its dist/app-bundle/latest.json) with what kiriya.love
 * serves. Signing needs every field the signature covers to be identical: version, minBuild,
 * appBuild, and each file's name and SHA-256. Returns the differences so a failed run says why.
 */
export function compareManifests(local, live) {
  const problems = [];
  for (const field of ["version", "minBuild", "appBuild"]) {
    if ((local?.[field] ?? null) !== (live?.[field] ?? null)) problems.push(`${field}: this commit builds ${JSON.stringify(local?.[field] ?? null)}, kiriya.love has ${JSON.stringify(live?.[field] ?? null)}`);
  }
  const index = (latest) => {
    const files = new Map();
    for (const entry of latest?.manifest ?? []) {
      if (files.has(entry.file_name)) problems.push(`${entry.file_name}: listed twice`);
      files.set(entry.file_name, entry.file_hash);
    }
    return files;
  };
  const mine = index(local);
  const theirs = index(live);
  const differ = [];
  const onlyLocal = [];
  const onlyLive = [];
  let same = 0;
  for (const [name, hash] of mine) {
    if (!theirs.has(name)) onlyLocal.push(name);
    else if (theirs.get(name) === hash) same += 1;
    else differ.push(name);
  }
  for (const name of theirs.keys()) if (!mine.has(name)) onlyLive.push(name);
  for (const name of differ) problems.push(`${name}: different bytes`);
  for (const name of onlyLocal) problems.push(`${name}: only in this commit's build`);
  for (const name of onlyLive) problems.push(`${name}: only on kiriya.love`);
  if (!mine.size) problems.push("this commit's build lists no files");
  return { ok: problems.length === 0, same, differ, onlyLocal, onlyLive, problems };
}

/**
 * Which version to build and sign. Normally the commit's own (vite.config.js: its committer time), and
 * kiriya.love must already serve exactly that. `trustLive` is the fallback for a Vercel build that
 * had no git and fell back to its build time: the live version is used only if it lies between the
 * commit's time (less `skew`) and now (plus `skew`), so a hijacked server can't push the version far
 * ahead and freeze later updates.
 */
export function chooseVersion({ commitTime, liveVersion, now = Date.now() / 1000, trustLive = false, skew = 600 }) {
  const expected = versionFromTime(commitTime);
  if (liveVersion === expected) return { ok: true, version: expected, expected };
  const liveTime = timeFromVersion(liveVersion);
  if (liveTime !== null && liveTime < commitTime - skew) {
    return { ok: false, expected, waiting: true, problem: `kiriya.love still serves ${liveVersion}, older than this commit (${expected}). Vercel may still be building: wait for the deploy to finish and run again.` };
  }
  if (!trustLive) {
    return { ok: false, expected, problem: `kiriya.love serves ${liveVersion}, but this commit's version is ${expected}. If Vercel built without git (its version is then its build time), run again with --trust-live-version.` };
  }
  if (liveTime === null) return { ok: false, expected, problem: `kiriya.love's version ${JSON.stringify(liveVersion)} isn't a 1.YYYYMMDD.HHMMSS version.` };
  if (liveTime > now + skew) return { ok: false, expected, problem: `kiriya.love's version ${liveVersion} is in the future: refusing it.` };
  return { ok: true, version: liveVersion, expected, trusted: true };
}

/** Problems with the signing key's folder or file modes (folder 700, key 600), or an empty list. */
export function keyPermissionProblems({ dirMode, fileMode }) {
  const problems = [];
  if ((dirMode & 0o077) !== 0) problems.push(`~/.kiriya-signing is mode ${(dirMode & 0o777).toString(8)}; it must be 700 (chmod 700 ~/.kiriya-signing)`);
  if (fileMode !== undefined && (fileMode & 0o077) !== 0) problems.push(`the key file is mode ${(fileMode & 0o777).toString(8)}; it must be 600`);
  return problems;
}

/**
 * The public build inputs Vercel takes from its env, from mobile/app-build-env.json in the commit
 * being signed. Only VITE_VAPID_PUBLIC_KEY is used today; VITE_API_ORIGIN must never be set for a
 * production bundle, so it is refused here.
 */
export function buildInputs(json) {
  const value = json?.VITE_VAPID_PUBLIC_KEY;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{80,100}$/.test(value)) throw new Error("mobile/app-build-env.json needs VITE_VAPID_PUBLIC_KEY (the public web-push key, the same as Vercel's)");
  if (json.VITE_API_ORIGIN !== undefined) throw new Error("mobile/app-build-env.json must not set VITE_API_ORIGIN");
  return { VITE_VAPID_PUBLIC_KEY: value };
}

/**
 * The environment for the iMac's build: nothing from the shell it was started in (a stray
 * VITE_API_ORIGIN or KW_BUNDLE_VERSION there would change the files), only a PATH with this Node,
 * HOME for npm's cache, the version and the public inputs. No NODE_ENV: with it set to production,
 * npm ci would leave out vite (a devDependency); vite build picks production by itself.
 */
export function cleanBuildEnv({ nodeBin, home, version, inputs, tmp }) {
  return {
    PATH: `${nodeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: home,
    TMPDIR: tmp,
    LANG: "en_US.UTF-8",
    KW_BUNDLE_VERSION: version,
    SITE_URL: "https://kiriya.love",
    npm_config_update_notifier: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
    ...inputs,
  };
}

/** A macOS sandbox profile that lets the build do anything except touch the signing key's folder. */
export const sandboxProfile = (keyDir) =>
  `(version 1)(allow default)(deny file-read* file-write* (subpath ${JSON.stringify(keyDir)}))`;
