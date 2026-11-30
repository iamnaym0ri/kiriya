import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "../db/client.js";
import { kiriya } from "../content/kiriya.js";
import { TAPS, tapByKey, tapCategory, tapWords } from "../../shared/taps.js";
import { STICKER_PACKS } from "../../shared/stickers.js";
import { isUploadUrl } from "./media.js";
import { notificationPreview } from "./loveNotes.js";
import { publish } from "./realtime.js";
import { sendToSubscribers } from "../push/webpush.js";
import { interceptTestSend } from "./appTestMode.js";
import { forgetUploads, reactionValue, refusePlain, refusePlainExtra, refusePlainReaction, sealedNotification, sealedTapNotification } from "./chatKeys.js";
import { previewText } from "../../shared/chatPreview.js";

// The private chat between Kiriya ("kiriya") and Josh ("admin"), docs/refactor/PLAN.md phase 4.

export const ROLES = ["kiriya", "admin"];
export const other = (role) => (role === "kiriya" ? "admin" : "kiriya");
export const TEXT_MAX = 4000;
const PAGE = 40;
const TAPS_PER_HOUR = 30;

// The chat's look (src/world/chat/theme). Round 4 (Josh): the theme and the background are theirs
// together (one setting, either of them changes it for both); the bubble design and the typing
// indicator are each person's own, and the other phone draws them that way too (her messages in her
// bubbles, his in his; his typing in the style he chose). The chat lock stays each person's own.
export const THEMES = ["lilac", "white", "cream", "dark", "love", "miku", "herbal", "sky"];
export const BUBBLES = ["lilac", "paper", "pixel", "kawaii", "cat", "flowers", "fairy", "gothic", "lovey", "cloud", "stamp", "ribbon", "melody", "jelly"];
export const BACKGROUNDS = ["theme", "plain", "petals", "hearts", "clouds", "notebook", "night", "photo", "miku", "maomao"];
export const TYPING = ["hearts", "maomao", "pencil", "dots", "bunny", "paws", "notes", "stars", "boba"];
export const LOCK_AFTER = [0, 60, 300];
export const SHARED_PREFS = ["theme", "background", "backgroundUrl", "backgroundKey", "photo"];
export const PERSONAL_PREFS = ["bubble", "typing", "lock"];
export const DEFAULT_PREFS = {
  theme: "lilac",
  bubble: "lilac",
  background: "theme",
  backgroundUrl: null,
  backgroundKey: null,
  photo: { x: 50, y: 50, zoom: 1, dim: 0.35, blur: 0 },
  typing: "hearts",
  lock: { on: false, after: 60, previews: false },
};
const SHARED_ROW = "shared";

async function settingValue(db, key) {
  const [row] = await db.select({ value: schema.settings.value }).from(schema.settings).where(eq(schema.settings.key, key));
  return row?.value;
}
/** What each of them is called in notifications: "Josh" (from the signature) and "Kiriya". */
export async function names(db) {
  const signature = (await settingValue(db, "signature")) ?? kiriya.signature;
  return { admin: String(signature).replace(/\s*<3\s*$/, "").trim() || "Josh", kiriya: kiriya.name };
}

// ---------- validation ----------

// Round 3: photos and videos travel as albums (1–10 per message, laid out like Discord's grid), and
// end-to-end encryption (src/lib/chatCrypto.js, owned by chat-room) seals bodies and media. The
// server never inspects sealed data: `enc` (on the message) and `sealed` (on each media entry) are
// opaque, size-capped JSON that is stored and handed back as is.
export const ALBUM_MAX = 10;
export const VIDEO_MAX_SECONDS = 180;
const ENC_MAX = 4096;
const SEALED_MAX = 2048;
const SEALED_BODY_MAX = 16000;
const CAPTION_MAX = 500;
const opaque = (max) => z.custom((value) => value !== undefined && value !== null && JSON.stringify(value).length <= max, "too big");
const sealed = { sealed: opaque(SEALED_MAX).optional() };

const giphyUrl = z.string().url().max(600).refine((url) => /^https:\/\/(media\d?|i)\.giphy\.com\//.test(url), "giphy only");
const BUILT_IN = new Set(STICKER_PACKS.flatMap((pack) => pack.stickers.map((sticker) => sticker.url)));
const builtInSticker = z.string().refine((url) => BUILT_IN.has(url), "unknown sticker");
const chatUpload = z.string().refine((u) => isUploadUrl(u, ["chat"]), "not one of ours");
const dims = { width: z.number().int().min(1).max(10000).optional(), height: z.number().int().min(1).max(10000).optional() };
const alt = { alt: z.string().max(200).optional() };
const mime = { mime: z.string().max(60).optional() };
const poster = z.object({ url: chatUpload, ...dims, ...mime, ...sealed }).strict();
const albumItem = z
  .object({
    type: z.enum(["image", "video"]),
    url: chatUpload,
    ...dims,
    ...alt,
    ...mime,
    ...sealed,
    duration: z.number().min(0).max(VIDEO_MAX_SECONDS + 5).optional(),
    poster: poster.optional(),
  })
  .strict()
  .refine((item) => (item.type === "video" ? item.duration !== undefined : item.duration === undefined && item.poster === undefined), "a video needs its length; a photo has none");
const legacyImage = z.object({ url: chatUpload, ...dims, ...alt, ...mime, ...sealed }).strict();
// While a message is sealed, a GIF's or sticker's link travels inside `sealed` (chat-room's choice).
const sealedOnly = z.object({ ...dims, sealed: opaque(SEALED_MAX) }).strict();
const MEDIA = {
  image: z.union([z.object({ items: z.array(albumItem).min(1).max(ALBUM_MAX) }).strict(), legacyImage]),
  gif: z.object({ url: giphyUrl, mp4: giphyUrl.optional(), webp: giphyUrl.optional(), still: giphyUrl.optional(), giphyId: z.string().max(80).optional(), ...dims, ...alt, ...sealed }).strict(),
  // Built-in and uploaded stickers (phase 4), and the iPhone's own stickers and Genmoji (round 3: a
  // PNG in the chat folder, sealed like a photo once the chat is).
  sticker: z.object({ url: z.union([builtInSticker, z.string().refine((u) => isUploadUrl(u, ["stickers", "chat"]))]), ...dims, ...alt, ...mime, ...sealed }).strict(),
  voice: z
    .object({
      url: chatUpload,
      duration: z.number().min(0.3).max(300),
      peaks: z.array(z.number().min(0).max(1)).max(64).optional(),
      ...mime,
      ...sealed,
    })
    .strict(),
};
/** Whether `media` is valid for a message of `kind` (sealed messages may carry gif/sticker links sealed). */
const mediaOk = (kind, media, isSealed) => MEDIA[kind].safeParse(media).success || (isSealed && (kind === "gif" || kind === "sticker") && sealedOnly.safeParse(media).success);

export const sendSchema = z
  .object({
    clientId: z.string().min(8).max(80).regex(/^[\w-]+$/),
    kind: z.enum(["text", "image", "gif", "sticker", "voice", "tap"]),
    body: z.string().max(SEALED_BODY_MAX).default(""),
    media: z.unknown().optional(),
    replyTo: z.string().uuid().nullable().optional(),
    enc: opaque(ENC_MAX).optional(),
    // Josh, 2026-11-30: words, photos and videos can go as a spoiler; photos and videos as view once.
    spoiler: z.boolean().optional(),
    // A photo's words hidden as well (or only them): its caption as a spoiler.
    spoilerCaption: z.boolean().optional(),
    once: z.boolean().optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const isSealed = input.enc !== undefined;
    if (input.spoiler && !["text", "image"].includes(input.kind)) ctx.addIssue({ code: "custom", message: "only words, photos and videos can be a spoiler" });
    if (input.once && input.kind !== "image") ctx.addIssue({ code: "custom", message: "only photos and videos can be view once" });
    if (input.spoilerCaption && (input.kind !== "image" || input.once)) ctx.addIssue({ code: "custom", message: "only a photo's caption can be hidden that way" });
    if (input.kind === "text" && !input.body.trim()) ctx.addIssue({ code: "custom", message: "empty" });
    // A signal: one of the known keys, or sealed on the phone (round 3e), when nothing here can tell which.
    if (input.kind === "tap" && !isSealed && !tapByKey[input.body]) ctx.addIssue({ code: "custom", message: "unknown tap" });
    if (input.kind === "tap" && input.media !== undefined && input.media !== null) ctx.addIssue({ code: "custom", message: "bad media" });
    if (!isSealed && input.body.length > TEXT_MAX) ctx.addIssue({ code: "custom", message: "too long" });
    if (MEDIA[input.kind] && !mediaOk(input.kind, input.media, isSealed)) ctx.addIssue({ code: "custom", message: "bad media" });
    if (!isSealed && ["image", "gif", "sticker", "voice"].includes(input.kind) && input.body.length > CAPTION_MAX) ctx.addIssue({ code: "custom", message: "caption too long" });
  });

/** An edit: new text for a text message, or a new caption for photos and videos (sealed again when the chat is sealed). */
export const editSchema = z
  .object({
    body: z.string().max(SEALED_BODY_MAX),
    enc: opaque(ENC_MAX).optional(),
    media: z.unknown().optional(),
  })
  .strict();
export const EDITABLE = ["text", "image"];

/** Every file a message's media points at (photos, videos, their posters, voice notes). */
export function mediaUrls(media) {
  if (!media || typeof media !== "object") return [];
  const entries = Array.isArray(media.items) ? media.items : [media];
  return entries.flatMap((entry) => [entry?.url, entry?.poster?.url]).filter((url) => typeof url === "string");
}

// ---------- reading ----------

/** What a quoted message shows above a reply: a line of text and, for media, its first picture. */
function replyPreviewMedia(row) {
  if (!row.media || row.once) return null;
  if (row.kind === "image") {
    const items = Array.isArray(row.media.items) ? row.media.items : [{ type: "image", ...row.media }];
    return { items: items.slice(0, 1), count: items.length };
  }
  // A voice note's quote is a miniature of it: its length and its waveform (sealed with it, so only
  // the phones can read it; plain notes from before the keys carry it as it is).
  if (row.kind === "voice")
    return { duration: row.media.duration, ...(typeof row.media.sealed === "string" ? { sealed: row.media.sealed } : {}), ...(Array.isArray(row.media.peaks) ? { peaks: row.media.peaks } : {}) };
  return row.media;
}

function shape(row, reactions, replies) {
  const reply = row.replyTo ? replies.get(row.replyTo) : null;
  const replyGone = reply?.deletedAt;
  return {
    id: row.id,
    clientId: row.clientId,
    sender: row.sender,
    kind: row.deletedAt ? "deleted" : row.kind,
    body: row.deletedAt ? "" : row.body,
    media: row.deletedAt ? null : row.media,
    enc: row.deletedAt ? null : (row.enc ?? null),
    replyTo: reply
      ? {
          id: reply.id,
          clientId: reply.clientId,
          sender: reply.sender,
          kind: replyGone ? "deleted" : reply.kind,
          // A sealed body can't be cut short without breaking it, so it travels whole.
          body: replyGone ? "" : reply.enc ? reply.body : reply.body.slice(0, 140),
          media: replyGone ? null : replyPreviewMedia(reply),
          enc: replyGone ? null : (reply.enc ?? null),
          ...(!replyGone && reply.spoiler ? { spoiler: true } : {}),
          ...(!replyGone && reply.spoilerCaption ? { spoilerCaption: true } : {}),
          ...(!replyGone && reply.once ? { once: true } : {}),
        }
      : row.replyTo
        ? { id: row.replyTo, sender: null, kind: "deleted", body: "", media: null, enc: null }
        : null,
    reactions: Object.fromEntries(reactions.filter((r) => r.messageId === row.id).map((r) => [r.role, r.emoji])),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.deletedAt ? null : (row.editedAt?.toISOString() ?? null),
    ...(!row.deletedAt && row.spoiler ? { spoiler: true } : {}),
    ...(!row.deletedAt && row.spoilerCaption ? { spoilerCaption: true } : {}),
    ...(!row.deletedAt && row.once ? { once: true, openedAt: row.openedAt?.toISOString() ?? null } : {}),
  };
}

async function decorate(db, rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const replyIds = [...new Set(rows.map((r) => r.replyTo).filter(Boolean))];
  const [reactions, replies] = await Promise.all([
    db.select().from(schema.chatReactions).where(inArray(schema.chatReactions.messageId, ids)),
    replyIds.length ? db.select().from(schema.chatMessages).where(inArray(schema.chatMessages.id, replyIds)) : [],
  ]);
  const byId = new Map(replies.map((r) => [r.id, r]));
  return rows.map((row) => shape(row, reactions, byId));
}

export async function readState(db) {
  const rows = await db.select().from(schema.chatReads);
  return Object.fromEntries(ROLES.map((role) => [role, rows.find((r) => r.role === role)?.readAt.toISOString() ?? null]));
}

/**
 * A page of the conversation, oldest first. `before` pages back through history; `after` catches up
 * from the newest message the phone already has (also used by the polling fallback).
 */
export async function listMessages(db, { before = null, after = null, limit = PAGE } = {}) {
  if (after) {
    // New messages, plus any edited or deleted since (a live "edited"/"deleted" event, or a phone
    // catching up after a dropped connection, picks those changes up here too).
    const since = new Date(after);
    const rows = await db
      .select()
      .from(schema.chatMessages)
      .where(or(gt(schema.chatMessages.createdAt, since), gt(schema.chatMessages.editedAt, since), gt(schema.chatMessages.deletedAt, since), gt(schema.chatMessages.openedAt, since)))
      .orderBy(asc(schema.chatMessages.createdAt))
      .limit(200);
    return { messages: await decorate(db, rows), next: null };
  }
  const rows = await db
    .select()
    .from(schema.chatMessages)
    .where(before ? lt(schema.chatMessages.createdAt, new Date(before)) : undefined)
    .orderBy(desc(schema.chatMessages.createdAt))
    .limit(limit + 1);
  const more = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  return { messages: await decorate(db, page), next: more ? page[0].createdAt.toISOString() : null };
}

export async function unreadMessages(db, role) {
  const reads = await readState(db);
  const since = reads[role] ? new Date(reads[role]) : new Date(0);
  const [{ unread }] = await db
    .select({ unread: count() })
    .from(schema.chatMessages)
    .where(and(eq(schema.chatMessages.sender, other(role)), gt(schema.chatMessages.createdAt, since), isNull(schema.chatMessages.deletedAt)));
  return unread;
}

/** For the letters hub's Messages door and the app badge: unread count and the latest message. */
export async function chatSummary(db, role) {
  const [[last], unread] = await Promise.all([
    db.select().from(schema.chatMessages).where(isNull(schema.chatMessages.deletedAt)).orderBy(desc(schema.chatMessages.createdAt)).limit(1),
    unreadMessages(db, role),
  ]);
  return {
    unread,
    last: last
      ? {
          sender: last.sender,
          kind: last.deletedAt ? "deleted" : last.kind,
          body: last.deletedAt ? "" : last.enc ? last.body : last.body.slice(0, 120),
          enc: last.deletedAt ? null : (last.enc ?? null),
          ...(!last.deletedAt && last.spoiler ? { spoiler: true } : {}),
          ...(!last.deletedAt && last.spoilerCaption ? { spoilerCaption: true } : {}),
          ...(!last.deletedAt && last.once ? { once: true } : {}),
          createdAt: last.createdAt.toISOString(),
        }
      : null,
  };
}

// ---------- writing ----------

export function chatNotification(message, from) {
  // Sealed (end to end): the words are only on the phones; the notification carries them sealed.
  if (message.enc && message.kind === "tap") return sealedTapNotification(message, from);
  if (message.enc) return sealedNotification(message, from);
  if (message.kind === "tap") {
    const tap = tapByKey[message.body];
    // Each of them in their own words (shared/taps.js), with the buttons that go with them.
    const words = tapWords(tap, message.sender, from);
    return { title: words.title, body: `${tap.kaomoji}  ${words.note}`, navigate: "/world/chat", kind: "tap", tap: tap.key, category: tapCategory(tap.key, message.sender), threadId: "chat", messageId: message.id };
  }
  // From before both of them had keys: "📷 4 photos: look!!", "🎬 a video", or the words of a text.
  const hidden = message.spoiler || message.spoilerCaption || message.once;
  const body =
    message.kind === "text" && !hidden
      ? notificationPreview(message.body, 140)
      : previewText({ kind: message.kind, body: hidden ? "" : notificationPreview(message.body, 100), media: message.media, spoiler: message.spoiler || message.spoilerCaption, once: message.once });
  return { title: from, body, navigate: "/world/chat", kind: "chat", threadId: "chat", messageId: message.id };
}

/**
 * Sends a message from `role`. Idempotent on clientId. Then, in the background (`after`), tells the
 * other person's phones and the live channel. Returns the stored message.
 */
export async function sendMessage(db, role, input, { after = (task) => task(), now = new Date() } = {}) {
  const data = sendSchema.parse(input);
  if (data.kind === "tap") {
    const [{ recent }] = await db
      .select({ recent: count() })
      .from(schema.chatMessages)
      .where(and(eq(schema.chatMessages.sender, role), eq(schema.chatMessages.kind, "tap"), gte(schema.chatMessages.createdAt, new Date(now.getTime() - 3600_000))));
    if (recent >= TAPS_PER_HOUR) throw Object.assign(new Error("That's a lot of love for one hour ♡ try again in a bit."), { status: 429 });
  }
  if (data.replyTo) {
    const [target] = await db.select({ id: schema.chatMessages.id }).from(schema.chatMessages).where(eq(schema.chatMessages.id, data.replyTo));
    if (!target) data.replyTo = null;
  }
  // Josh trying the app's buttons in test mode: checked like a real send, but never saved or sent to her.
  const test = await interceptTestSend(db, role, data, { after, now });
  if (test) return test;
  await refusePlain(db, data);
  const [inserted] = await db
    .insert(schema.chatMessages)
    .values({
      clientId: data.clientId,
      sender: role,
      kind: data.kind,
      body: data.kind === "text" && !data.enc ? data.body.trim() : data.body,
      media: data.media ?? null,
      enc: data.enc ?? null,
      replyTo: data.replyTo ?? null,
      // A view-once is never also a spoiler (Josh, 2026-11-30); one sent that way is just view once.
      spoiler: Boolean(data.spoiler) && !data.once,
      spoilerCaption: Boolean(data.spoilerCaption),
      once: Boolean(data.once),
      createdAt: now,
    })
    .onConflictDoNothing({ target: schema.chatMessages.clientId })
    .returning();
  let row = inserted;
  if (!row) {
    [row] = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.clientId, data.clientId));
    if (row.sender !== role) throw Object.assign(new Error("conflict"), { status: 409 });
    return (await decorate(db, [row]))[0];
  }
  // Sending counts as having read everything up to now.
  await markRead(db, role, now, { quiet: true });
  const [message] = await decorate(db, [row]);
  const from = (await names(db))[role];
  await after(() =>
    Promise.allSettled([
      publish("message", { id: message.id, sender: role, at: message.createdAt }),
      sendToSubscribers(db, chatNotification(message, from), { role: other(role), ttlSeconds: 24 * 3600 }),
    ]),
  );
  return message;
}

/**
 * Edits one of your own messages: a text's words, or the caption under photos and videos. The other
 * phone hears "edited" and catches up. Returns the message, or null when it isn't yours to edit.
 */
export async function editMessage(db, role, id, input, { now = new Date() } = {}) {
  const data = editSchema.parse(input);
  const [row] = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.id, id));
  if (!row || row.sender !== role || row.deletedAt || row.once || !EDITABLE.includes(row.kind)) return null;
  await refusePlain(db, { kind: row.kind, enc: data.enc });
  const isSealed = data.enc !== undefined;
  const body = row.kind === "text" && !isSealed ? data.body.trim() : data.body;
  if (row.kind === "text" && !body.trim()) throw Object.assign(new Error("A message can’t be empty. Delete it instead?"), { status: 400 });
  if (!isSealed && body.length > (row.kind === "text" ? TEXT_MAX : CAPTION_MAX)) throw Object.assign(new Error("That’s a little too long."), { status: 400 });
  if (data.media !== undefined && !mediaOk(row.kind, data.media, isSealed)) throw Object.assign(new Error("bad media"), { status: 400 });
  const [updated] = await db
    .update(schema.chatMessages)
    .set({ body, editedAt: now, ...(isSealed ? { enc: data.enc } : row.enc ? { enc: null } : {}), ...(data.media !== undefined ? { media: data.media } : {}) })
    .where(and(eq(schema.chatMessages.id, id), isNull(schema.chatMessages.deletedAt)))
    .returning();
  if (!updated) return null;
  await publish("edited", { id, sender: role, at: now.toISOString() });
  return (await decorate(db, [updated]))[0];
}

/**
 * Deletes one of your own messages for both of them: its words and files are wiped (a row stays
 * behind only so replies can say "original message was deleted" and phones can catch up), its
 * reactions go, and its files are removed from storage unless it was saved to your memories.
 */
export async function deleteMessage(db, role, id, { after = (task) => task() } = {}) {
  const [row] = await db
    .select()
    .from(schema.chatMessages)
    .where(and(eq(schema.chatMessages.id, id), eq(schema.chatMessages.sender, role), isNull(schema.chatMessages.deletedAt)));
  if (!row) return false;
  const [gone] = await db
    .update(schema.chatMessages)
    .set({ deletedAt: new Date(), body: "", media: null, enc: null })
    .where(and(eq(schema.chatMessages.id, id), isNull(schema.chatMessages.deletedAt)))
    .returning({ id: schema.chatMessages.id });
  if (!gone) return false;
  await db.delete(schema.chatReactions).where(eq(schema.chatReactions.messageId, id));
  await publish("deleted", { id });
  const files = mediaUrls(row.media);
  if (files.length)
    await after(async () => {
      const [kept] = await db
        .select({ id: schema.memories.id })
        .from(schema.memories)
        .where(and(eq(schema.memories.kind, "message"), eq(schema.memories.sourceId, id)));
      if (!kept) await forgetFiles(files);
    });
  return true;
}

/**
 * Opens a view-once photo or video (Josh, 2026-11-30): only the one it was sent to, only once. Its
 * phone has already fetched and opened the files when it asks; from here they're gone (the row keeps
 * only "opened" and when), and the sender's phone hears "opened". Asking again just returns it.
 * Returns the message, or null when there's no such view-once for `role` to open.
 */
export async function openOnce(db, role, id, { after = (task) => task(), now = new Date() } = {}) {
  const [row] = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.id, id));
  if (!row || !row.once || row.deletedAt || row.sender === role) return null;
  if (row.openedAt) return (await decorate(db, [row]))[0];
  const [opened] = await db
    .update(schema.chatMessages)
    .set({ openedAt: now, media: null })
    .where(and(eq(schema.chatMessages.id, id), isNull(schema.chatMessages.openedAt), isNull(schema.chatMessages.deletedAt)))
    .returning();
  if (!opened) return (await decorate(db, (await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.id, id)))))[0] ?? null;
  await publish("opened", { id, at: now.toISOString() });
  const files = mediaUrls(row.media);
  if (files.length) await after(() => forgetFiles(files));
  return (await decorate(db, [opened]))[0];
}

/** Removes chat files from storage (Blob in production, the dev folder locally). Never throws. */
async function forgetFiles(urls) {
  const { blobReadConfigured, blobOptions } = await import("./blob.js");
  for (const url of urls) {
    try {
      if (url.startsWith("/api/uploads/media?path=")) {
        const pathname = new URL(url, "http://local").searchParams.get("path");
        if (!pathname?.startsWith("chat/") || !blobReadConfigured()) continue;
        const { del } = await import("@vercel/blob");
        await del(pathname, blobOptions());
      } else if (/^\/api\/uploads\/file\/chat-[a-f0-9]{16}\.[a-z0-9]+$/.test(url)) {
        const { unlink } = await import("node:fs/promises");
        const path = await import("node:path");
        await unlink(path.resolve(".data/uploads", url.split("/").pop()));
      }
    } catch {
      // A file that can't be removed now just stays; nothing links to it any more.
    }
  }
}

export async function react(db, role, messageId, emoji) {
  if (emoji && !reactionValue.safeParse(emoji).success) throw Object.assign(new Error("That reaction didn’t stick."), { status: 400 });
  const [message] = await db.select({ id: schema.chatMessages.id, sender: schema.chatMessages.sender }).from(schema.chatMessages).where(eq(schema.chatMessages.id, messageId));
  if (!message) return null;
  // Only the other person reacts to a message (Josh, 2026-11-30); taking an old one away still works.
  if (emoji && message.sender === role) throw Object.assign(new Error("Reactions are for each other's messages ♡"), { status: 400 });
  // Sealed on the phone once the chat is (src/lib/chatCrypto/core.js sealReaction): opaque here.
  await refusePlainReaction(db, emoji);
  if (!emoji) await db.delete(schema.chatReactions).where(and(eq(schema.chatReactions.messageId, messageId), eq(schema.chatReactions.role, role)));
  else
    await db
      .insert(schema.chatReactions)
      .values({ messageId, role, emoji })
      .onConflictDoUpdate({ target: [schema.chatReactions.messageId, schema.chatReactions.role], set: { emoji, createdAt: new Date() } });
  await publish("reaction", { messageId, role, emoji: emoji ?? null });
  return { messageId, role, emoji: emoji ?? null };
}

/** Moves the read marker forward (never back). */
export async function markRead(db, role, at = new Date(), { quiet = false } = {}) {
  await db.execute(sql`INSERT INTO chat_reads(role, read_at) VALUES (${role}, ${at.toISOString()}::timestamptz)
    ON CONFLICT(role) DO UPDATE SET read_at = GREATEST(chat_reads.read_at, excluded.read_at)`);
  if (!quiet) await publish("read", { role, at: at.toISOString() });
  return readState(db);
}

// ---------- typing without Ably (polling fallback) ----------

export async function setTyping(db, role, now = new Date()) {
  const value = { at: now.toISOString() };
  await db.insert(schema.kv).values({ key: `chat:typing:${role}`, value }).onConflictDoUpdate({ target: schema.kv.key, set: { value, updatedAt: now } });
}
/** A message sent ends "typing…" at once, instead of a few seconds after it arrived. */
export async function clearTyping(db, role) {
  await db.delete(schema.kv).where(eq(schema.kv.key, `chat:typing:${role}`));
}
export async function typingOf(db, role, now = new Date()) {
  const [row] = await db.select().from(schema.kv).where(eq(schema.kv.key, `chat:typing:${role}`));
  return Boolean(row && now.getTime() - Date.parse(row.value.at) < 6000);
}

// ---------- presence: active, inactive or asleep ----------
// Each phone checks in while the app is open (the chat summary the tab bar polls about every
// minute), with its time zone, so the other one's chat header can say "active", "inactive" or,
// at night where they are, "sleep". Josh previewing her side never checks in as her.

export const ACTIVE_FOR_MS = 150_000;
const presenceKey = (role) => `chat:presence:${role}`;
const knownZone = (tz) => {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export async function notePresence(db, role, { tz = null, now = new Date() } = {}) {
  const [row] = await db.select().from(schema.kv).where(eq(schema.kv.key, presenceKey(role)));
  const zone = knownZone(tz) ? tz : (row?.value?.tz ?? null);
  // At most one write every 30 s per person.
  if (row && now.getTime() - Date.parse(row.value.at) < 30_000 && row.value.tz === zone) return;
  const value = { at: now.toISOString(), tz: zone };
  await db.insert(schema.kv).values({ key: presenceKey(role), value }).onConflictDoUpdate({ target: schema.kv.key, set: { value, updatedAt: now } });
}

export async function presenceOf(db, role) {
  const [row] = await db.select().from(schema.kv).where(eq(schema.kv.key, presenceKey(role)));
  return { seenAt: row?.value?.at ?? null, tz: row?.value?.tz ?? null };
}

// ---------- preferences ----------

const prefsSchema = z
  .object({
    theme: z.enum(THEMES).optional(),
    bubble: z.enum(BUBBLES).optional(),
    background: z.enum(BACKGROUNDS).optional(),
    // Her own photo; sealed end to end once the chat is (its file key, sealed, in backgroundKey).
    backgroundUrl: z.string().refine((u) => isUploadUrl(u, ["backgrounds", "chat"])).nullable().optional(),
    backgroundKey: z.object({ k: z.string().regex(/^[\w-]{1,24}$/), sealed: z.string().regex(/^[\w-]{38,1024}$/) }).strict().nullable().optional(),
    photo: z
      .object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), zoom: z.number().min(1).max(3), dim: z.number().min(0).max(0.85), blur: z.number().min(0).max(16) })
      .strict()
      .optional(),
    typing: z.enum(TYPING).optional(),
    lock: z.object({ on: z.boolean(), after: z.union(LOCK_AFTER.map((n) => z.literal(n))), previews: z.boolean() }).strict().optional(),
  })
  .strict();
const pick = (value, keys) => Object.fromEntries(keys.filter((key) => value?.[key] !== undefined).map((key) => [key, value[key]]));
async function prefsRow(db, role) {
  const [row] = await db.select().from(schema.chatPrefs).where(eq(schema.chatPrefs.role, role));
  return row?.prefs ?? null;
}
async function writePrefsRow(db, role, prefs) {
  await db
    .insert(schema.chatPrefs)
    .values({ role, prefs })
    .onConflictDoUpdate({ target: schema.chatPrefs.role, set: { prefs, updatedAt: new Date() } });
}

/**
 * Their shared look. The first time it's read (round 4), the theme and background Josh had chosen
 * become theirs together: Kiriya hasn't opened the app yet, so his choice is the one in use.
 */
export async function sharedLook(db) {
  const stored = await prefsRow(db, SHARED_ROW);
  if (stored) return { ...pick(DEFAULT_PREFS, SHARED_PREFS), ...pick(stored, SHARED_PREFS) };
  const fromJosh = pick((await prefsRow(db, "admin")) ?? {}, SHARED_PREFS);
  const look = { ...pick(DEFAULT_PREFS, SHARED_PREFS), ...fromJosh };
  await db.insert(schema.chatPrefs).values({ role: SHARED_ROW, prefs: look }).onConflictDoNothing({ target: schema.chatPrefs.role });
  return { ...pick(DEFAULT_PREFS, SHARED_PREFS), ...pick((await prefsRow(db, SHARED_ROW)) ?? look, SHARED_PREFS) };
}

/**
 * Everything a phone needs to draw the chat for `role`: the shared theme and background, this
 * person's own bubbles, typing indicator and lock, and the other person's bubbles and typing
 * indicator (`theirs`), so their messages and their "typing…" look the way they chose.
 */
export async function readPrefs(db, role) {
  const [shared, mine, theirs] = await Promise.all([sharedLook(db), prefsRow(db, role), prefsRow(db, other(role))]);
  const own = { ...pick(DEFAULT_PREFS, PERSONAL_PREFS), ...pick(mine ?? {}, PERSONAL_PREFS) };
  return { ...shared, ...own, theirs: { bubble: theirs?.bubble ?? DEFAULT_PREFS.bubble, typing: theirs?.typing ?? DEFAULT_PREFS.typing } };
}

/** Saves a change: the theme and background for both of them, the rest for this person. Tells the other phone. */
export async function savePrefs(db, role, input) {
  const data = prefsSchema.parse(input);
  const shared = pick(data, SHARED_PREFS);
  const personal = pick(data, PERSONAL_PREFS);
  if (Object.keys(shared).length) await writePrefsRow(db, SHARED_ROW, { ...(await sharedLook(db)), ...shared });
  if (Object.keys(personal).length) await writePrefsRow(db, role, { ...((await prefsRow(db, role)) ?? {}), ...personal });
  // The other phone redraws at once (Ably); without Ably it re-reads the look every little while.
  if (Object.keys(shared).length || data.bubble || data.typing) await publish("look", { by: role, at: new Date().toISOString() }).catch(() => {});
  return readPrefs(db, role);
}

// ---------- stickers they upload ----------

export async function listStickers(db) {
  return db.select().from(schema.chatStickers).orderBy(desc(schema.chatStickers.createdAt));
}
export async function addSticker(db, role, { url, label = "" }) {
  if (!isUploadUrl(url, ["stickers"])) throw Object.assign(new Error("bad sticker"), { status: 400 });
  // A shared shelf the server could read: closed once the chat is sealed (stickers sent in the chat are sealed in their message).
  await refusePlainExtra(db, true);
  const [row] = await db.insert(schema.chatStickers).values({ url, label: String(label).slice(0, 60), createdBy: role }).returning();
  return row;
}
export async function removeSticker(db, id) {
  const [row] = await db.delete(schema.chatStickers).where(eq(schema.chatStickers.id, id)).returning({ id: schema.chatStickers.id });
  return Boolean(row);
}

// ---------- our memories ----------

async function snapshotOf(db, role, kind, sourceId) {
  if (kind === "message") {
    const [row] = await db.select().from(schema.chatMessages).where(and(eq(schema.chatMessages.id, sourceId), isNull(schema.chatMessages.deletedAt)));
    // A view-once photo or video is never kept (Josh, 2026-11-30).
    if (row?.once) return null;
    // Sealed messages stay sealed in the copy (with what the phones need to open it again).
    return row && { sender: row.sender, kind: row.kind, clientId: row.clientId, body: row.body, media: row.media, enc: row.enc ?? null, at: row.createdAt.toISOString() };
  }
  if (kind === "note") {
    // Little notes: only ones delivered to whoever is saving it (or sent by Josh, when he saves).
    const [row] = await db.select().from(schema.loveNotes).where(eq(schema.loveNotes.id, sourceId));
    if (!row || (role === "kiriya" && row.recipient !== "kiriya")) return null;
    return { title: row.title, body: row.body, at: (row.sentAt ?? row.sendAt).toISOString() };
  }
  if (kind === "letter") {
    const [row] = await db.select().from(schema.letters).where(eq(schema.letters.id, sourceId));
    if (!row || (row.unlockAt && row.unlockAt > new Date())) return null;
    return { title: row.title, body: row.body, at: row.createdAt.toISOString() };
  }
  if (kind === "jar") {
    const [row] = await db.select().from(schema.kv).where(eq(schema.kv.key, `notejar:pull:${sourceId}`));
    return row && { label: row.value.note.label, text: row.value.note.text, byline: row.value.note.byline, at: row.value.at };
  }
  return null;
}
const memoryKind = z.enum(["message", "note", "letter", "jar"]);
export async function addMemory(db, role, { kind, sourceId, caption = "" }) {
  memoryKind.parse(kind);
  if (typeof sourceId !== "string" || sourceId.length > 80) throw Object.assign(new Error("bad source"), { status: 400 });
  // No screen writes a caption yet; once the chat is sealed, one would have to come sealed too.
  await refusePlainExtra(db, String(caption ?? "").trim());
  const snapshot = await snapshotOf(db, role, kind, sourceId);
  if (!snapshot) throw Object.assign(new Error("That can't be saved."), { status: 404 });
  const [row] = await db
    .insert(schema.memories)
    .values({ savedBy: role, kind, sourceId, snapshot, caption: String(caption).slice(0, 300) })
    .onConflictDoNothing({ target: [schema.memories.kind, schema.memories.sourceId] })
    .returning();
  if (row) return row;
  const [existing] = await db.select().from(schema.memories).where(and(eq(schema.memories.kind, kind), eq(schema.memories.sourceId, sourceId)));
  return existing;
}
// The memories page's shelves (src/world/chat/memories): what a saved message is, by its kind.
export const MEMORY_SHELVES = {
  messages: sql`${schema.memories.kind} = 'message' AND ${schema.memories.snapshot}->>'kind' IN ('text', 'tap')`,
  pictures: sql`${schema.memories.kind} = 'message' AND ${schema.memories.snapshot}->>'kind' IN ('image', 'gif', 'sticker')`,
  voice: sql`${schema.memories.kind} = 'message' AND ${schema.memories.snapshot}->>'kind' = 'voice'`,
  letters: sql`${schema.memories.kind} IN ('note', 'letter', 'jar')`,
};
export async function listMemories(db, { before = null, shelf = null, limit = 30 } = {}) {
  const filters = [before ? lt(schema.memories.createdAt, new Date(before)) : undefined, shelf ? MEMORY_SHELVES[shelf] : undefined].filter(Boolean);
  const rows = await db
    .select()
    .from(schema.memories)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(schema.memories.createdAt))
    .limit(limit + 1);
  return { items: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].createdAt.toISOString() : null };
}
/** The chat messages kept in our memories (their ids), for the little saved mark in the chat. */
export async function savedMessageIds(db) {
  const rows = await db.select({ id: schema.memories.sourceId }).from(schema.memories).where(eq(schema.memories.kind, "message"));
  return rows.map((row) => row.id);
}

/** How many memories sit on each shelf, for the page's tabs. */
export async function memoryCounts(db) {
  const entries = await Promise.all(
    Object.entries(MEMORY_SHELVES).map(async ([shelf, where]) => [shelf, (await db.select({ n: count() }).from(schema.memories).where(where))[0].n]),
  );
  return Object.fromEntries(entries);
}
export async function removeMemory(db, id, { after = (task) => task() } = {}) {
  const [row] = await db.delete(schema.memories).where(eq(schema.memories.id, id)).returning();
  // A photo kept only for this memory (its message was deleted) goes with it.
  if (row?.kind === "message") {
    const links = mediaUrls(row.snapshot?.media);
    if (links.length) await after(() => forgetUploads(db, links));
  }
  return Boolean(row);
}

export { TAPS };
