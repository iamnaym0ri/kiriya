// Spoilers and view once in the chat (Josh, 2026-11-30), through the real API.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../server/db/schema.js";
import { eq } from "drizzle-orm";
import { hashPassphrase } from "../server/auth/passphrase.js";

for (const name of ["DATABASE_URL", "kData_DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "QSTASH_TOKEN", "VAPID_PUBLIC_KEY", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CRON_SECRET", "OPENAI_API_KEY", "APNS_KEY", "ABLY_API_KEY", "GIPHY_API_KEY"])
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
const { default: app } = await import("../server/app.js");
const chat = await import("../server/lib/chat.js");
app.onError((error) => { throw error; });

function request(route, { method = "GET", cookie, body } = {}) {
  const original = new URL(`/api/${route}`, "https://kiriya.love");
  const rewritten = new URL("/api", original);
  rewritten.search = original.search;
  rewritten.searchParams.set("__route", original.pathname.slice(5));
  // Vercel also echoes the rewrite's named parameter as its own query value.
  rewritten.searchParams.set("route", original.pathname.slice(5));
  return handlers[method](new Request(rewritten, {
    method,
    headers: { "x-kw": "1", ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}
const json = async (response, status = 200) => {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
};
async function unlock(role) {
  const response = await request("session/unlock", { method: "POST", body: { passphrase: phrases[role] } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}
const send = (cookie, body, status = 201) => request("me/chat/messages", { method: "POST", cookie, body: { clientId: randomUUID(), ...body } }).then((r) => json(r, status));


const photoMedia = (n, type = "image") => ({
  items: [type === "video" ? { type: "video", url: `/api/uploads/media?path=chat%2F9${n}-ab12cd34.mp4`, width: 720, height: 1280, duration: 4 } : { type: "image", url: `/api/uploads/media?path=chat%2F9${n}-ab12cd34.webp`, width: 900, height: 1200 }],
});

const her = await unlock("kiriya");
const josh = await unlock("admin");

test("Spoilers: words, photos and videos can be one; view once: only photos and videos (Josh, 2026-11-30)", async () => {
  const words = await send(josh, { kind: "text", body: "guess what i got you", spoiler: true });
  assert.equal(words.spoiler, true);
  assert.equal(words.once, undefined);
  const pic = await send(josh, { kind: "image", media: photoMedia(1), spoiler: true });
  assert.equal(pic.spoiler, true);
  await send(josh, { kind: "gif", media: { url: "https://media.giphy.com/media/abc/giphy.gif" }, spoiler: true }, 400);
  await send(josh, { kind: "text", body: "hi", once: true }, 400);
  await send(josh, { kind: "voice", media: { url: "/api/uploads/media?path=chat%2F95-ab12cd34.m4a", duration: 3 }, once: true }, 400);
  const plain = await send(josh, { kind: "text", body: "just words" });
  assert.equal(plain.spoiler, undefined, "nothing extra on everyday messages");
  assert.equal(plain.spoilerCaption, undefined);
});

test("A spoiler photo hides just the photo; its words only with spoilerCaption (Josh, 2026-11-30)", async () => {
  const photoOnly = await send(josh, { kind: "image", body: "look!!", media: photoMedia(6), spoiler: true });
  assert.equal(photoOnly.spoiler, true);
  assert.equal(photoOnly.spoilerCaption, undefined, "the caption shows");
  const both = await send(josh, { kind: "image", body: "it's a puppy", media: photoMedia(7), spoiler: true, spoilerCaption: true });
  assert.equal(both.spoiler, true);
  assert.equal(both.spoilerCaption, true);
  const wordsOnly = await send(josh, { kind: "image", body: "guess", media: photoMedia(8), spoilerCaption: true });
  assert.equal(wordsOnly.spoiler, undefined, "the photo shows");
  assert.equal(wordsOnly.spoilerCaption, true);
  await send(josh, { kind: "text", body: "hi", spoilerCaption: true }, 400);
  await send(josh, { kind: "image", body: "x", media: photoMedia(9), once: true, spoilerCaption: true }, 400);
  // Its notification, summary and quote don't give the caption away either.
  const note = chat.chatNotification({ sender: "admin", id: "m", clientId: "c", kind: "image", body: "guess", media: photoMedia(8), spoilerCaption: true }, "Josh");
  assert.equal(note.body, "✦ spoiler · 📷 a photo");
  const summary = await json(await request("me/chat/summary", { cookie: her }));
  assert.equal(summary.last.spoilerCaption, true);
  const reply = await send(her, { kind: "text", body: "!!", replyTo: wordsOnly.id });
  assert.equal(reply.replyTo.spoilerCaption, true);
  // Never a spoiler and a view-once at once: it goes as just view once.
  const onceOnly = await send(josh, { kind: "image", media: photoMedia(10), once: true, spoiler: true });
  assert.equal(onceOnly.once, true);
  assert.equal(onceOnly.spoiler, undefined);
});

test("Notifications, quotes and previews never give a spoiler or a view-once away", async () => {
  const note = (message) => chat.chatNotification({ sender: "admin", id: "m", clientId: "c", ...message }, "Josh");
  assert.equal(note({ kind: "text", body: "the surprise is a puppy", spoiler: true }).body, "✦ a spoiler");
  assert.equal(note({ kind: "image", body: "look", media: photoMedia(2), spoiler: true }).body, "✦ spoiler · 📷 a photo");
  assert.equal(note({ kind: "image", body: "", media: photoMedia(3, "video"), once: true }).body, "① view once · 🎬 a video");
  assert.equal(note({ kind: "text", body: "hello" }).body, "hello");
  // Sealed: never the sealed words themselves (the phone's own safe line, or this).
  const sealed = note({ kind: "text", body: "x".repeat(40), spoiler: true, enc: { v: 1, k: "k1" } });
  assert.equal(sealed.sealed.b, undefined);
  assert.equal(sealed.body, "✦ a spoiler");
  assert.equal(note({ kind: "text", body: "x".repeat(40), enc: { v: 1, k: "k1" } }).sealed.b, "x".repeat(40), "everyday sealed messages unchanged");

  const secret = await send(josh, { kind: "text", body: "it's a puppy", spoiler: true });
  const summary = await json(await request("me/chat/summary", { cookie: her }));
  assert.equal(summary.last.spoiler, true);
  const reply = await send(her, { kind: "text", body: "omg", replyTo: secret.id });
  assert.equal(reply.replyTo.spoiler, true);
  const once = await send(josh, { kind: "image", media: photoMedia(4), once: true });
  const quoted = await send(her, { kind: "text", body: "!!", replyTo: once.id });
  assert.equal(quoted.replyTo.once, true);
  assert.equal(quoted.replyTo.media, null, "a view-once never shows in a quote");
});

test("View once: only the one it was sent to can open it, once; then its files are gone for good", async () => {
  const once = await send(josh, { kind: "image", media: photoMedia(5), once: true });
  assert.deepEqual([once.once, once.openedAt], [true, null]);
  const open = (cookie, id = once.id) => request(`me/chat/messages/${id}/open`, { method: "POST", cookie });
  assert.equal((await open(josh)).status, 404, "the sender can't open it");
  // Not editable, not kept in our memories.
  assert.equal((await request(`me/chat/messages/${once.id}`, { method: "PATCH", cookie: josh, body: { body: "caption" } })).status, 404);
  assert.equal((await request("me/memories", { method: "POST", cookie: her, body: { kind: "message", sourceId: once.id } })).status, 404);

  const before = new Date(Date.now() - 1).toISOString();
  const opened = await json(await open(her));
  assert.equal(opened.media, null);
  assert.ok(opened.openedAt);
  // Asking again changes nothing.
  const again = await json(await open(her));
  assert.deepEqual([again.media, again.openedAt], [null, opened.openedAt]);
  // Both phones see "opened" (and a phone catching up picks it up).
  const page = await json(await request(`me/chat/messages?after=${encodeURIComponent(before)}`, { cookie: josh }));
  const seen = page.messages.find((m) => m.id === once.id);
  assert.deepEqual([seen?.media, seen?.openedAt], [null, opened.openedAt]);
  const [row] = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.id, once.id));
  assert.equal(row.media, null, "the stored message no longer points at any file");

  // Something that isn't a view-once isn't "opened".
  const normal = await send(josh, { kind: "image", media: photoMedia(6) });
  assert.equal((await open(her, normal.id)).status, 404);
});
