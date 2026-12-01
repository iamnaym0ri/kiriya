// The chat's live delivery (server/lib/realtime.js, useChatLive in src/lib/chat.js). Ably's MAU
// pricing refuses the old `ably` package (error 40168), which left the chat silent until it was
// reopened (Josh, 2026-11-30). The phones use @ably/pubsub-device and the server
// @ably/pubsub-server, and the chat polls whenever the live connection isn't up. No network here.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (file) => readFile(path.join(repo, file), "utf8");
globalThis.fetch = () => {
  throw new Error("External network is disabled in these tests");
};

async function sources(dir) {
  const out = [];
  for (const entry of await readdir(path.join(repo, dir), { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && /\.(m?js|jsx)$/.test(entry.name)) out.push(path.join(entry.parentPath ?? entry.path, entry.name));
  }
  return out;
}

test("Each side uses its own Ably package, and the old one is gone", async () => {
  const pkg = JSON.parse(await read("package.json"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.equal(deps.ably, undefined, "the old ably package is refused by Ably (40168)");
  assert.match(deps["@ably/pubsub-device"], /^3\.\d+\.\d+$/);
  assert.match(deps["@ably/pubsub-server"], /^3\.\d+\.\d+$/);
  // Only the import lines count (comments may name the other package).
  const IMPORT = /(?:from\s+|import\()\s*["'](?:ably|@ably\/[\w-]+)["']/g;
  const importsOf = async (dir) =>
    (await Promise.all((await sources(dir)).map(async (file) => ({ file, text: ((await readFile(file, "utf8")).match(IMPORT) ?? []).join("\n") })))).filter(({ text }) => text);
  for (const { file, text } of await importsOf("src")) {
    assert.doesNotMatch(text, /["']ably["']/, `${file}: old package`);
    // A phone that loaded the server package would declare itself a server.
    assert.doesNotMatch(text, /@ably\/pubsub-server/, `${file}: server package on a phone`);
  }
  for (const { file, text } of await importsOf("server")) {
    assert.doesNotMatch(text, /["']ably["']/, `${file}: old package`);
    assert.doesNotMatch(text, /@ably\/pubsub-device/, `${file}: device package on the server`);
  }
  assert.match(await read("src/lib/chat.js"), /import\("@ably\/pubsub-device"\)/);
  assert.match(await read("server/lib/realtime.js"), /from "@ably\/pubsub-server"/);
});

test("A phone's live token: its own name, the chat's channel and play together's, and no server claim", async () => {
  process.env.ABLY_API_KEY = "appTest.keyTest:c2VjcmV0LXNlY3JldC1zZWNyZXQ";
  const { realtimeToken, ablyConfigured, CHAT_CHANNEL, DUO_CHANNEL } = await import("../server/lib/realtime.js");
  assert.equal(ablyConfigured(), true);
  for (const role of ["kiriya", "admin"]) {
    const request = await realtimeToken(role);
    assert.equal(request.keyName, "appTest.keyTest");
    assert.equal(request.clientId, role);
    const capability = JSON.parse(request.capability);
    assert.deepEqual(Object.keys(capability).sort(), [CHAT_CHANNEL, DUO_CHANNEL].sort());
    for (const channel of [CHAT_CHANNEL, DUO_CHANNEL]) assert.deepEqual(capability[channel].slice().sort(), ["presence", "publish", "subscribe"]);
    assert.ok(request.mac && request.nonce && request.timestamp, "signed");
    assert.doesNotMatch(JSON.stringify(request), /clientType|"server"/, "devices are counted as devices");
  }
});

test("An open chat polls until the live connection is up, and again whenever it drops", async () => {
  const source = await read("src/lib/chat.js");
  const live = source.slice(source.indexOf("export function useChatLive"), source.indexOf("const notifyTyping"));
  assert.ok(live.indexOf("startPoll();") < live.indexOf('import("@ably/pubsub-device")'), "polls while connecting");
  assert.match(live, /connection\.on\("connected", \(\) => \{\s*stopPoll\(\);\s*catchUp\(\);/);
  assert.match(live, /connection\.on\(\["disconnected", "suspended", "failed"\], startPoll\)/);
  assert.match(live, /catchUp\(\{ full: true \}\)/, "the fallback re-reads the whole latest page (reads, reactions)");
  assert.match(live, /return \(\) => \{\s*closed = true;\s*stopPoll\(\);/);
});
