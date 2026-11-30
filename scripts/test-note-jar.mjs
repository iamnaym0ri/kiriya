import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, isNull, like } from "drizzle-orm";
import * as schema from "../server/db/schema.js";

// Never a delivery provider: pushes are captured by a fake sender, and QStash stays off. Set before
// the server modules load, because env.js reads the environment once.
process.env.QSTASH_TOKEN = "";
process.env.VAPID_PUBLIC_KEY = "test-public";
process.env.VAPID_PRIVATE_KEY = "test-private";
const {
  addJarNote, announceJar,
  announceSkipped, announceTime, remindJar, reminderTime, chooseNote, deleteJarNote, editJarNote, jarNote, keepNote,
  listJarNotes, nextRelease, noteHistory, pullNote, readNoteJar, peekNote, reactToPull, herJarMarks,
} = await import("../server/lib/noteJar.js");
const { saveCheckin } = await import("../server/lib/checkin.js");
const { birthdayInfo } = await import("../server/lib/birthday.js");
const client = new PGlite(), db = drizzle({ client, schema });
await migrate(db, { migrationsFolder: new URL("../server/db/migrations", import.meta.url).pathname });

// Monday 2026-11-23, Singapore (UTC+8).
const at = (iso) => new Date(iso);
const evening = at("2026-11-23T14:00:00Z"); // 22:00 SGT
const morning = at("2026-11-24T00:00:00Z"); // 08:00 SGT
const later = at("2026-11-24T03:00:00Z"); // 11:00 SGT
const day = "2026-11-24";
const opts = (now = later) => ({ day, now, random: () => 0.3 });
const blank = () => ({ revision: 0, seen: [], ever: [], recent: [], last: null, daily: null });
const sent = [];
const fakeSend = async (_db, message, options) => { sent.push({ message, options }); return { sent: 1, failed: 0, targets: 1 }; };

try {
  await test("The bundled library is gone: an empty jar says so instead of breaking", async () => {
    const jar = await readNoteJar(db, day, { now: later });
    assert.equal(jar.total, 0);
    assert.equal(jar.fresh, 0);
    await assert.rejects(pullNote(db, randomUUID(), opts()), (error) => error.code === "jar_empty");
    assert.equal(chooseNote(blank(), { pool: [] }), null);
    // Josh's preview gets a marked sample instead, and nothing is saved.
    const sample = await pullNote(db, randomUUID(), { ...opts(), preview: true });
    assert.equal(sample.preview, true);
    assert.equal(sample.sample, true);
    assert.equal(sample.note.id, "sample");
    assert.equal((await readNoteJar(db, day, { now: later })).pulled, 0);
  });

  await test("A note written tonight waits for 08:00 tomorrow; one written before 08:00 joins that morning", () => {
    assert.equal(nextRelease(evening).toISOString(), "2026-11-24T00:00:00.000Z");
    assert.equal(nextRelease(at("2026-11-23T23:30:00Z")).toISOString(), "2026-11-24T00:00:00.000Z");
    assert.equal(nextRelease(at("2026-11-24T00:00:01Z")).toISOString(), "2026-11-25T00:00:00.000Z");
    assert.equal(announceTime(day, 10).toISOString(), "2026-11-24T02:00:00.000Z", "her later 'not before' hour wins");
    assert.equal(announceTime(day, 7).toISOString(), "2026-11-24T00:00:00.000Z", "never earlier than 08:00");
  });

  let first, second, sadNote;
  await test("Josh's notes stay hidden until morning, then light the heart and come out first, oldest first", async () => {
    first = await addJarNote(db, { text: "  first little note  " }, { now: evening });
    second = await addJarNote(db, { text: "second little note" }, { now: at("2026-11-23T14:05:00Z") });
    sadNote = await addJarNote(db, { text: "for the heavy days", feelings: ["sad", "not-a-feeling", "sad"] }, { now: at("2026-11-23T14:10:00Z") });
    assert.equal(first.text, "first little note");
    assert.deepEqual(sadNote.feelings, ["sad"]);
    const tonight = await readNoteJar(db, "2026-11-23", { now: evening });
    assert.equal(tonight.total, 0, "nothing joins the jar before 08:00");
    await assert.rejects(pullNote(db, randomUUID(), { day: "2026-11-23", now: evening }), (e) => e.code === "jar_empty");
    const jar = await readNoteJar(db, day, { now: morning });
    assert.equal(jar.total, 3);
    assert.equal(jar.fresh, 3);
    // Her mood doesn't hold a new note back: new notes come out first, in the order he wrote them.
    await saveCheckin(db, day, { mood: "cloud", address: "she/they", energy: 2, feeling: "happy" });
    const a = await pullNote(db, randomUUID(), opts(morning));
    const b = await pullNote(db, randomUUID(), opts(morning));
    assert.deepEqual([a.note.text, b.note.text], ["first little note", "second little note"]);
    assert(a.fresh && b.fresh);
    assert.match(a.note.byline, /^— /);
    assert.equal(a.note.label, "a little note, just for u");
    assert.equal((await readNoteJar(db, day, { now: morning })).fresh, 1);
  });

  await test("After the new ones, the mood-aware rotation takes over and never repeats a note back to back", async () => {
    const c = await pullNote(db, randomUUID(), opts());
    assert.equal(c.note.text, "for the heavy days");
    assert.equal(c.note.label, "for the heavy days");
    assert.equal((await readNoteJar(db, day, { now: later })).fresh, 0);
    let last = c.note.id;
    for (let i = 0; i < 6; i++) {
      const next = await pullNote(db, randomUUID(), opts());
      assert.notEqual(next.note.id, last);
      assert.notEqual(next.note.text, "for the heavy days", "a sad-day note stays out of a happy day once it's no longer new");
      assert(!next.fresh);
      last = next.note.id;
    }
    // A note written only for another mood still beats an empty jar.
    const pool = [jarNote({ id: "x", text: "only for sad days", feelings: ["sad"] })];
    assert.equal(chooseNote(blank(), { pool, feeling: "happy" }).note.id, "x");
  });

  await test("Editing or deleting a note never rewrites what she already pulled or kept", async () => {
    const [pulled] = (await noteHistory(db)).items.filter((item) => item.note.id === first.id);
    await keepNote(db, pulled.id, true);
    await editJarNote(db, first.id, { text: "edited later", feelings: ["playful"] });
    assert(await deleteJarNote(db, second.id));
    assert(!(await deleteJarNote(db, second.id)));
    const history = await noteHistory(db, { saved: true });
    assert.equal(history.items.find((item) => item.id === pulled.id).note.text, "first little note");
    assert.equal((await readNoteJar(db, day, { now: later })).total, 2);
  });

  await test("Her history from the old library survives the erase", async () => {
    const old = { id: randomUUID(), note: { id: "old-library-note", label: "ur art deserves some love", text: "an original kept note from before.", byline: "✦ kiriya.love", feelings: [], theme: "art" }, day: "2026-09-16", at: "2026-09-16T02:00:00.000Z", ordinal: 0, saved: true, revisited: false };
    await db.insert(schema.kv).values({ key: "notejar:pull:" + old.id, value: old });
    assert.deepEqual((await noteHistory(db, { saved: true })).items.find((item) => item.id === old.id), old);
    assert.notEqual((await pullNote(db, randomUUID(), opts())).note.id, "old-library-note");
  });

  await test("Admin preview shows what she gets next, including notes still waiting, and changes nothing", async () => {
    const waiting = await addJarNote(db, { text: "a preview of tomorrow" }, { now: later });
    const before = await readNoteJar(db, day, { now: later }), history = await noteHistory(db);
    const preview = await pullNote(db, randomUUID(), { ...opts(), preview: true });
    assert(preview.preview);
    assert.equal(preview.note.id, waiting.id);
    assert.deepEqual(await readNoteJar(db, day, { now: later }), before);
    assert.deepEqual(await noteHistory(db), history);
    const listed = await listJarNotes(db, { now: later });
    assert.equal(listed.notes.find((n) => n.id === waiting.id).status, "waiting");
    assert.equal(listed.notes.find((n) => n.id === first.id).status, "read");
    assert.deepEqual(listed.counts, { total: 3, waiting: 1, inJar: 0, read: 2 });
  });

  await test("Repeated and concurrent pulls with one request ID return one delivery", async () => {
    const id = randomUUID(), before = (await readNoteJar(db, day, { now: later })).pulled;
    const results = await Promise.all(Array.from({ length: 6 }, () => pullNote(db, id, opts())));
    assert.equal(new Set(results.map((r) => r.note.id)).size, 1);
    assert.equal((await readNoteJar(db, day, { now: later })).pulled, before + 1);
  });

  await test("The morning push goes out once, counts only unread new notes, and respects her hours", async () => {
    await db.update(schema.jarNotes).set({ announcedAt: null });
    // Wednesday 08:00: tomorrow's preview note is now released and unread.
    const wednesday = at("2026-11-25T00:00:30Z");
    const report = await announceJar(db, { now: wednesday, send: fakeSend });
    assert.equal(report.unread, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].message.title, "a new little note in your jar ♡");
    assert.equal(sent[0].message.navigate, "/world#note-jar");
    assert.equal(sent[0].options.role, "kiriya");
    const again = await announceJar(db, { now: wednesday, send: fakeSend });
    assert.equal(again.announced, 0);
    assert.equal(sent.length, 1, "a second call can't buzz her twice");
    assert.equal((await db.select().from(schema.kv).where(eq(schema.kv.key, "notejar:announce:last")))[0].value.unread, 1);
    // Notes she already drew before the push don't get announced as new.
    const read = await addJarNote(db, { text: "read before the push" }, { now: at("2026-11-25T01:00:00Z") });
    await db.update(schema.jarNotes).set({ firstPulledAt: at("2026-11-26T00:10:00Z") }).where(eq(schema.jarNotes.id, read.id));
    const quiet = await announceJar(db, { now: at("2026-11-26T00:30:00Z"), send: fakeSend });
    assert.equal(quiet.unread, 0);
    assert.equal(sent.length, 1);
    // Late at night (after her window) nothing is sent and nothing is claimed.
    await addJarNote(db, { text: "late" }, { now: at("2026-11-26T01:00:00Z") });
    const night = await announceJar(db, { now: at("2026-11-27T15:00:00Z"), send: fakeSend });
    assert.equal(night.skipped, "after her notification hours");
    assert.equal(sent.length, 1);
  });

  await test("Skipping the wait tells her at once inside her hours; late at night the morning does", async () => {
    sent.length = 0;
    // Notes the earlier tests left unannounced stay out of this one (and are put back after).
    const pending = await db.update(schema.jarNotes).set({ announcedAt: at("2026-11-20T00:00:00Z") }).where(isNull(schema.jarNotes.announcedAt)).returning({ id: schema.jarNotes.id });
    // Thursday 14:00 in Singapore: a note waiting for Friday's morning, released early.
    const afternoon = at("2026-11-26T06:00:00Z");
    const early = await addJarNote(db, { text: "skipped the wait" }, { now: afternoon });
    await editJarNote(db, early.id, { releaseNow: true }, { now: afternoon });
    const told = await announceSkipped(db, { now: afternoon, send: fakeSend });
    assert.equal(told.unread, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].message.title, "a new little note in your jar ♡");
    assert.equal(sent[0].options.role, "kiriya");
    // The morning job then finds nothing new: no second buzz for the same note.
    assert.equal((await announceJar(db, { now: at("2026-11-27T02:00:30Z"), send: fakeSend })).announced, 0);
    assert.equal(sent.length, 1);
    // 23:30 in Singapore: released, but she hears about it in the morning instead.
    const late = at("2026-11-27T15:30:00Z");
    const night = await addJarNote(db, { text: "skipped at night" }, { now: late });
    await editJarNote(db, night.id, { releaseNow: true }, { now: late });
    const waits = await announceSkipped(db, { now: late, send: fakeSend });
    assert.equal(waits.waits, "morning");
    assert.equal(sent.length, 1, "nothing at night");
    const [row] = await db.select().from(schema.jarNotes).where(eq(schema.jarNotes.id, night.id));
    assert.equal(row.announcedAt, null, "left for the morning's announcement");
    // Tidy up for the tests that follow.
    await db.delete(schema.jarNotes).where(eq(schema.jarNotes.id, early.id));
    await db.delete(schema.jarNotes).where(eq(schema.jarNotes.id, night.id));
    for (const { id } of pending) await db.update(schema.jarNotes).set({ announcedAt: null }).where(eq(schema.jarNotes.id, id));
  });

  await test("The evening nudge comes once, only while new notes are still undrawn, inside her hours", async () => {
    sent.length = 0;
    assert.equal(reminderTime("2026-11-27", 22).toISOString(), "2026-11-27T11:00:00.000Z", "19:00 SGT");
    assert.equal(reminderTime("2026-11-27", 18).toISOString(), "2026-11-27T09:00:00.000Z", "an hour before her quiet time");
    const seven = at("2026-11-27T11:00:30Z");
    assert((await readNoteJar(db, "2026-11-27", { now: seven })).fresh >= 1, "yesterday's late note is still in the jar");
    const report = await remindJar(db, { now: seven, send: fakeSend });
    assert.equal(report.reminded, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].message.kind, "reminder");
    assert.match(sent[0].message.title, /waiting since this morning/);
    assert.equal((await remindJar(db, { now: seven, send: fakeSend })).skipped, "already reminded today");
    assert.equal((await remindJar(db, { now: at("2026-11-28T15:30:00Z"), send: fakeSend })).skipped, "outside her notification hours");
    assert.equal(sent.length, 1);
  });

  await test("Birthday returns every September 15 and stops the next day, including future years", () => {
    for (const year of [2026, 2027, 2028, 2030]) {
      assert(!birthdayInfo(`${year}-09-14`).isBirthday); assert(birthdayInfo(`${year}-09-15`).isBirthday); assert(!birthdayInfo(`${year}-09-16`).isBirthday);
    }
  });

  await test("No daily limit: the next note is ready before she taps, and the pull keeps exactly that note", async () => {
    // Many pulls in one day, each one instant: peek shows the next note, the pull keeps it.
    let last = null;
    for (let i = 0; i < 12; i++) {
      const peeked = await peekNote(db, { day, now: later, random: Math.random });
      assert(peeked?.note?.id, "the jar always has a next note while it has notes");
      const before = await readNoteJar(db, day, { now: later });
      assert.equal((await peekNote(db, { day, now: later })).note.text.length > 0, true);
      assert.deepEqual(await readNoteJar(db, day, { now: later }), before, "peeking takes nothing out of the jar");
      const pulled = await pullNote(db, randomUUID(), { day, now: later, random: Math.random, prefer: peeked.note.id });
      assert.equal(pulled.note.id, peeked.note.id, "what she saw is what she keeps");
      assert.equal(pulled.reaction, null);
      if (last && before.total > 1) assert.notEqual(pulled.note.id, last, "never the same note twice in a row");
      last = pulled.note.id;
    }
    // A stale preference (a note no longer allowed, or gone) falls back to the usual pick.
    const fallback = await pullNote(db, randomUUID(), { ...opts(), prefer: "00000000-0000-4000-8000-000000000000" });
    assert(fallback.note.id);
    // New notes still come first, whatever the app had ready.
    const fresh = await addJarNote(db, { text: "brand new" }, { now: later });
    await editJarNote(db, fresh.id, { releaseNow: true }, { now: later });
    assert.equal((await peekNote(db, { day, now: later })).note.id, fresh.id);
    assert.equal((await peekNote(db, { day, now: later })).fresh, true);
    const other = (await listJarNotes(db, { now: later })).notes.find((n) => n.id !== fresh.id && n.status === "read");
    assert.equal((await pullNote(db, randomUUID(), { ...opts(), prefer: other.id })).note.id, fresh.id);
  });

  await test("Josh's previews go round the whole jar and change nothing for her", async () => {
    const before = await readNoteJar(db, day, { now: later }), history = await noteHistory(db);
    const { notes } = await listJarNotes(db, { now: later });
    const seen = [];
    for (let i = 0; i < notes.length; i++) {
      const peek = await peekNote(db, { day, now: later, preview: true, exclude: seen });
      const pull = await pullNote(db, randomUUID(), { ...opts(), preview: true, prefer: peek.note.id, exclude: seen });
      assert.equal(pull.note.id, peek.note.id);
      assert(!seen.includes(pull.note.id), "each preview is a note he hasn't just seen");
      seen.push(pull.note.id);
    }
    assert.equal(new Set(seen).size, notes.length);
    assert.deepEqual(await readNoteJar(db, day, { now: later }), before);
    assert.deepEqual(await noteHistory(db), history);
  });

  await test("Her reactions on jar notes are kept on her pull, and Josh sees them on his notes", async () => {
    const pulled = await pullNote(db, randomUUID(), opts());
    const hearted = await reactToPull(db, pulled.id, "heart");
    assert.equal(hearted.reaction, "heart");
    assert.equal(hearted.note.text, pulled.note.text, "the snapshot itself is untouched");
    assert.equal((await reactToPull(db, pulled.id, "🥹")).reaction, "🥹");
    assert.equal(await reactToPull(db, randomUUID(), "heart"), null);
    const marks = await herJarMarks(db, [pulled.note.id]);
    assert.equal(marks.get(pulled.note.id).reaction, "🥹");
    assert(marks.get(pulled.note.id).pulls >= 1);
    const listed = (await listJarNotes(db, { now: later })).notes.find((n) => n.id === pulled.note.id);
    assert.equal(listed.her.reaction, "🥹");
    // Taking it back clears it, unless an earlier pull of the same note still has one.
    await reactToPull(db, pulled.id, null);
    const after = (await herJarMarks(db, [pulled.note.id])).get(pulled.note.id);
    assert.notEqual(after.reaction, "🥹");
    // A note she never pulled has no marks.
    const untouched = await addJarNote(db, { text: "never pulled" }, { now: later });
    assert.equal((await listJarNotes(db, { now: later })).notes.find((n) => n.id === untouched.id).her.pulls, 0);
    await deleteJarNote(db, untouched.id);
  });

  await test("Pull snapshots stay immutable rows in kv", async () => {
    const count = (await db.select().from(schema.kv).where(like(schema.kv.key, "notejar:pull:%"))).length;
    const state = (await db.select().from(schema.kv).where(eq(schema.kv.key, "notejar:state")))[0].value;
    assert.equal(count, state.revision + 1, "every real pull plus the one carried over from the old library");
  });
} finally { await client.close(); }
