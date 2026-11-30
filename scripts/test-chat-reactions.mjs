// The hold menu's quick reactions (src/world/chat/reactions.js; Josh, 2026-11-30): 💔 😭 🤭 🥺 ✨ 😍 💀
// by default, learning what each of them reacts with most; and the first emoji out of whatever the
// emoji keyboard typed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_REACTIONS, firstEmoji, quickReactions } from "../src/world/chat/reactions.js";

const reacted = (me, emojis) => emojis.map((emoji, i) => ({ id: String(i), reactions: { [me]: emoji, other: "😭" } }));

test("The defaults: heartbreak, crying, giggle, pleading, sparkles, heart eyes, skull", () => {
  assert.deepEqual(DEFAULT_REACTIONS, ["💔", "😭", "🤭", "🥺", "✨", "😍", "💀"]);
  assert.deepEqual(quickReactions([], "kiriya"), DEFAULT_REACTIONS);
});

test("The row learns: favourites (used twice or more) come first, most used first, still seven", () => {
  const row = quickReactions(reacted("kiriya", ["🫶", "🫶", "🫶", "😤", "😤", "🐱", "✨", "✨"]), "kiriya");
  assert.deepEqual(row, ["🫶", "✨", "😤", "💔", "😭", "🤭", "🥺"]);
  assert.equal(row.length, 7);
  assert(!row.includes("🐱"), "used once isn't a favourite yet");
  // Only her own reactions count, and the red heart (a double-tap) never takes a place.
  assert.deepEqual(quickReactions(reacted("kiriya", ["♥", "♥", "❤️", "❤️"]), "kiriya"), DEFAULT_REACTIONS);
  assert.deepEqual(quickReactions(reacted("admin", ["🫶", "🫶"]), "kiriya"), DEFAULT_REACTIONS);
});

test("Her current reaction on the held message is always in the row, so she can take it back", () => {
  const row = quickReactions([], "kiriya", "🦋");
  assert.equal(row.length, 7);
  assert(row.includes("🦋"));
  assert.equal(quickReactions([], "kiriya", "😭").filter((e) => e === "😭").length, 1);
});

test("The first whole emoji from the keyboard: skin tones, families and flags stay whole", () => {
  assert.equal(firstEmoji("🫶🏽"), "🫶🏽");
  assert.equal(firstEmoji("ok 👩‍❤️‍👨 yes"), "👩‍❤️‍👨");
  assert.equal(firstEmoji("🇸🇬"), "🇸🇬");
  assert.equal(firstEmoji("❤️"), "❤️");
  assert.equal(firstEmoji("hello"), null);
  assert.equal(firstEmoji(""), null);
});
