#!/usr/bin/env node
// Signs the iPhone app's over-the-air update after a deploy (docs/refactor/IOS-APP.md, "Signed
// updates"). Run on the iMac, the only place the private key lives (~/.kiriya-signing/):
//
//   node scripts/sign-app-bundle.mjs --token-file <admin token file>      after each deploy
//   node scripts/sign-app-bundle.mjs --dry-run --out record.json           check and sign, publish nothing
//   node scripts/sign-app-bundle.mjs --init-key                            once: make the key pair
//   node scripts/sign-app-bundle.mjs --public-key                          print the public key and id
//
// What a run does:
//  1. Takes the commit to sign from this checkout (`main` by default, or --commit <rev>), never from
//     the server, and works out its version (1.YYYYMMDD.HHMMSS of its commit time, vite.config.js).
//  2. Reads https://kiriya.love/app-bundle/latest.json and waits for nothing: if Vercel hasn't
//     finished, it says so and stops.
//  3. Builds that commit itself from a clean `git archive` with `npm ci --ignore-scripts` and the
//     same `npm run build` Vercel runs, in a macOS sandbox that can't read ~/.kiriya-signing, with a
//     clean environment: this Node, the version, and the public inputs in mobile/app-build-env.json.
//  4. Signs only if every file's SHA-256, the version, minBuild and appBuild are identical to what
//     kiriya.love serves (ECDSA P-256 / SHA-256 over shared/appBundleSignature.js canonicalBundle).
//  5. Stores the signature with PUT /api/admin/app-bundle/signature, then reads it back from the
//     public GET /api/app-bundle/signature and checks it the way the app will.
// Exit codes: 0 signed (or checked, with --dry-run), 1 refused, 2 the deploy isn't live yet.
import { execFileSync, spawn } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, webcrypto } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { APP_BUNDLE_KEYS, keyIdOf, signBundle, toBase64, verifyBundle } from "../shared/appBundleSignature.js";
import { buildInputs, chooseVersion, cleanBuildEnv, compareManifests, keyPermissionProblems, sandboxProfile } from "./lib/app-signing.mjs";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const KEY_DIR = path.join(homedir(), ".kiriya-signing");
const KEY_FILE = path.join(KEY_DIR, "app-bundle-key.pem");
const BUILDS = path.join(homedir(), ".cache", "kiriya-signing", "builds");
const SANDBOX = "/usr/bin/sandbox-exec";
const { subtle } = webcrypto;

function parseArgs(argv) {
  const args = { commit: "main", site: "https://kiriya.love" };
  const flags = new Set(["--dry-run", "--trust-live-version", "--check-served", "--init-key", "--public-key", "--no-sandbox", "--rebuild"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (flags.has(arg)) args[arg.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = true;
    else if (["--commit", "--site", "--out", "--token-file", "--build-env"].includes(arg) && argv[i + 1]) {
      args[arg.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = argv[(i += 1)];
    } else throw new Error(`unknown argument ${arg} (see the top of scripts/sign-app-bundle.mjs)`);
  }
  args.site = args.site.replace(/\/+$/, "");
  return args;
}

const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function run(command, args, { cwd, env, sandbox }) {
  const [file, argv] = sandbox ? [SANDBOX, ["-p", sandboxProfile(KEY_DIR), command, ...args]] : [command, args];
  return new Promise((resolve, reject) => {
    const child = spawn(file, argv, { cwd, env, stdio: ["ignore", "inherit", "inherit"] });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited with ${code}`))));
  });
}

async function fetchJson(url, init) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, ok: response.ok, body };
}

// ---- the key -------------------------------------------------------------------------------------

async function keyProblems() {
  const dir = await stat(KEY_DIR).catch(() => null);
  const file = await stat(KEY_FILE).catch(() => null);
  if (!dir || !file) return [`no signing key at ${KEY_FILE}: run node scripts/sign-app-bundle.mjs --init-key`];
  return keyPermissionProblems({ dirMode: dir.mode, fileMode: file.mode });
}

async function publicKeyOf(privateKey) {
  const spki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  return { id: await keyIdOf(spki, subtle), spki: toBase64(spki) };
}

async function initKey() {
  if (existsSync(KEY_FILE)) throw new Error(`${KEY_FILE} already exists; not replacing it (move it away first if you really mean to)`);
  await mkdir(KEY_DIR, { recursive: true, mode: 0o700 });
  await chmod(KEY_DIR, 0o700);
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  await writeFile(KEY_FILE, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  await chmod(KEY_FILE, 0o600);
  const pub = await publicKeyOf(privateKey);
  console.log(`Made a new signing key in ${KEY_FILE} (folder 700, file 600). It never leaves this Mac.`);
  console.log(`Public key for shared/appBundleSignature.js APP_BUNDLE_KEYS:\n  { id: "${pub.id}", spki: "${pub.spki}" }`);
}

async function loadSigningKey() {
  const problems = await keyProblems();
  if (problems.length) throw new Error(problems.join("\n"));
  const keyObject = createPrivateKey(await readFile(KEY_FILE, "utf8"));
  const pub = await publicKeyOf(keyObject);
  const der = keyObject.export({ type: "pkcs8", format: "der" });
  const key = await subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { key, pub };
}

// ---- the build -----------------------------------------------------------------------------------

async function pruneBuilds(keep) {
  const entries = await readdir(BUILDS, { withFileTypes: true }).catch(() => []);
  const dirs = await Promise.all(entries.filter((e) => e.isDirectory()).map(async (e) => ({ name: e.name, at: (await stat(path.join(BUILDS, e.name))).mtimeMs })));
  for (const { name } of dirs.sort((a, b) => b.at - a.at).slice(keep)) await rm(path.join(BUILDS, name), { recursive: true, force: true });
}

/** Builds `sha` at `version` in its own folder, or reuses that folder's finished build. */
async function buildCommit({ sha, version, args }) {
  const dir = path.join(BUILDS, `${sha.slice(0, 12)}-${version}`);
  const marker = path.join(dir, "signer-build.json");
  const node = process.execPath;
  const done = JSON.parse(await readFile(marker, "utf8").catch(() => "null"));
  if (!args.rebuild && done?.sha === sha && done?.version === version && done?.node === process.version) {
    console.log(`Reusing the build in ${dir} (finished ${done.at}).`);
    return { dir, latest: JSON.parse(await readFile(path.join(dir, "src/dist/app-bundle/latest.json"), "utf8")) };
  }
  await rm(dir, { recursive: true, force: true });
  const src = path.join(dir, "src");
  const tmp = path.join(dir, "tmp");
  await mkdir(src, { recursive: true });
  await mkdir(tmp, { recursive: true });
  const tar = path.join(dir, "source.tar");
  git("archive", "--format=tar", `--output=${tar}`, sha);
  execFileSync("tar", ["-xf", tar, "-C", src]);
  await rm(tar);

  const envFile = args.buildEnv ? path.resolve(args.buildEnv) : path.join(src, "mobile/app-build-env.json");
  const inputs = buildInputs(JSON.parse(await readFile(envFile, "utf8").catch(() => {
    throw new Error(`${envFile} is missing (a commit from before signed updates? pass --build-env mobile/app-build-env.json)`);
  })));
  const env = cleanBuildEnv({ nodeBin: path.dirname(node), home: homedir(), version, inputs, tmp });
  const sandbox = !args.noSandbox && existsSync(SANDBOX);
  if (!sandbox) console.warn("! Building without the sandbox: build code could read ~/.kiriya-signing.");
  const npm = path.join(path.dirname(node), "npm");
  console.log(`Building ${sha.slice(0, 12)} as ${version} with Node ${process.version}${sandbox ? " (sandboxed)" : ""}…`);
  await run(npm, ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: src, env, sandbox });
  await run(npm, ["run", "build"], { cwd: src, env, sandbox });
  const latest = JSON.parse(await readFile(path.join(src, "dist/app-bundle/latest.json"), "utf8"));
  await writeFile(marker, JSON.stringify({ sha, version, node: process.version, at: new Date().toISOString() }));
  await pruneBuilds(3);
  return { dir, latest };
}

async function checkServed(live) {
  const queue = [...live.manifest];
  const bad = [];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const entry = queue.shift();
        const response = await fetch(entry.download_url, { cache: "no-store" });
        const data = Buffer.from(await response.arrayBuffer());
        if (!response.ok || createHash("sha256").update(data).digest("hex") !== entry.file_hash) bad.push(`${entry.file_name} (${response.status})`);
      }
    }),
  );
  return bad;
}

// ---- the run -------------------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.initKey) return initKey();
  if (args.publicKey) {
    const { pub } = await loadSigningKey();
    const trusted = APP_BUNDLE_KEYS.some((k) => k.id === pub.id && k.spki === pub.spki);
    console.log(`{ id: "${pub.id}", spki: "${pub.spki}" }${trusted ? "  (the app trusts this key)" : "  (NOT in APP_BUNDLE_KEYS)"}`);
    return 0;
  }
  // Fail early on the key and the token, before spending a minute on the build.
  const keyIssues = await keyProblems();
  if (keyIssues.length) throw new Error(keyIssues.join("\n"));
  const tokenFile = args.tokenFile ?? process.env.KW_ADMIN_TOKEN_FILE;
  if (!args.dryRun && !(tokenFile && existsSync(tokenFile))) {
    console.error("✗ To publish, pass --token-file <file with an admin bearer token> (or use --dry-run to check and sign only).");
    return 1;
  }

  const sha = git("rev-parse", "--verify", `${args.commit}^{commit}`);
  const commitTime = Number(git("show", "-s", "--format=%ct", sha));
  const latestUrl = `${args.site}/app-bundle/latest.json`;
  const fetched = await fetchJson(`${latestUrl}?signer=${Date.now()}`);
  if (!fetched.ok || !fetched.body?.version || !Array.isArray(fetched.body.manifest)) {
    console.error(`✗ ${latestUrl} answered ${fetched.status} without a manifest.`);
    return 1;
  }
  const live = fetched.body;
  console.log(`Commit ${sha.slice(0, 12)} (${args.commit}); kiriya.love serves ${live.version}${live.commit ? ` from ${String(live.commit).slice(0, 12)}` : ""}, ${live.manifest.length} files.`);
  const chosen = chooseVersion({ commitTime, liveVersion: live.version, trustLive: Boolean(args.trustLiveVersion) });
  if (!chosen.ok) {
    console.error(`✗ ${chosen.problem}`);
    return chosen.waiting ? 2 : 1;
  }
  if (chosen.trusted) console.warn(`! Using kiriya.love's version ${live.version} (this commit's own would be ${chosen.expected}); it is within the commit's time and now.`);

  const { dir, latest: local } = await buildCommit({ sha, version: chosen.version, args });
  const comparison = compareManifests(local, live);
  if (!comparison.ok) {
    console.error(`✗ Not signing: kiriya.love doesn't serve exactly what ${sha.slice(0, 12)} builds (${comparison.same} files identical, ${comparison.problems.length} differences):`);
    for (const line of comparison.problems.slice(0, 25)) console.error(`  - ${line}`);
    if (comparison.problems.length > 25) console.error(`  … and ${comparison.problems.length - 25} more`);
    console.error(`  The iMac's build is in ${dir}.`);
    return 1;
  }
  console.log(`✓ All ${comparison.same} files are identical to this commit's build, with the same version, minBuild and appBuild.`);
  if (args.checkServed) {
    const bad = await checkServed(live);
    if (bad.length) {
      console.error(`✗ kiriya.love served ${bad.length} files whose bytes don't match the manifest: ${bad.slice(0, 10).join(", ")}`);
      return 1;
    }
    console.log(`✓ Every served file matches its SHA-256.`);
  }

  const { key, pub } = await loadSigningKey();
  if (!APP_BUNDLE_KEYS.some((k) => k.id === pub.id && k.spki === pub.spki)) {
    console.error(`✗ The key in ${KEY_FILE} (${pub.id}) isn't one the app trusts (shared/appBundleSignature.js).`);
    return 1;
  }
  const record = await signBundle(live, key, pub.id, { subtle, commit: sha });
  const self = await verifyBundle(live, record, { subtle });
  if (!self.ok) throw new Error(`the new signature doesn't verify (${self.reason})`);
  console.log(`✓ Signed ${live.version} with key ${pub.id} (manifest digest ${record.digest.slice(0, 16)}…).`);
  if (args.out) {
    await writeFile(path.resolve(args.out), `${JSON.stringify(record, null, 2)}\n`);
    console.log(`  Wrote the signature to ${path.resolve(args.out)}.`);
  }
  if (args.dryRun) {
    console.log("  --dry-run: nothing was sent to kiriya.love.");
    return 0;
  }

  const token = (await readFile(tokenFile, "utf8")).trim();
  const bundle = { version: live.version, minBuild: live.minBuild ?? null, appBuild: live.appBuild ?? null, manifest: live.manifest.map(({ file_name, file_hash }) => ({ file_name, file_hash })) };
  const stored = await fetchJson(`${args.site}/api/admin/app-bundle/signature`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "x-kw": "1", "content-type": "application/json" },
    body: JSON.stringify({ record, bundle }),
  });
  if (!stored.ok) {
    console.error(`✗ kiriya.love didn't store the signature (${stored.status} ${stored.body?.error ?? ""}: ${stored.body?.message ?? ""}).`);
    return 1;
  }
  const served = await fetchJson(`${args.site}/api/app-bundle/signature?version=${encodeURIComponent(live.version)}&signer=${Date.now()}`);
  const check = await verifyBundle(live, served.body, { subtle });
  if (!check.ok) {
    console.error(`✗ Stored, but the public signature route answers ${served.status} and it doesn't verify (${check.reason}).`);
    return 1;
  }
  console.log(`✓ Published. Phones take ${live.version} on their next update check (opening the app, or every 10 minutes while open).`);
  return 0;
}

main().then(
  (code) => process.exit(code ?? 0),
  (error) => {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  },
);
