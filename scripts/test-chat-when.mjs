// The chat's day labels and message times (src/world/chat/when.js; Josh, 2026-11-30): Today,
// Yesterday, the weekday for the rest of the week, then "Nov 26 Saturday" (and the year when it
// isn't this one). Singapore's clock, whatever the phone's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayKey, dayLabel, timeOf } from "../src/world/chat/when.js";

// Monday 30 November 2026, 10:00 in Singapore.
const now = Date.parse("2026-11-30T02:00:00Z");
const at = (sgt) => new Date(`${sgt}+08:00`).toISOString();

test("Days read Today, Yesterday, a weekday, then the date", () => {
  assert.equal(dayLabel(at("2026-11-30T00:05:00"), now), "Today");
  assert.equal(dayLabel(at("2026-11-29T23:59:00"), now), "Yesterday");
  assert.equal(dayLabel(at("2026-11-28T12:00:00"), now), "Saturday");
  assert.equal(dayLabel(at("2026-11-24T08:00:00"), now), "Tuesday", "six days ago: still its weekday");
  assert.equal(dayLabel(at("2026-11-23T08:00:00"), now), "Nov 23 Monday", "a week ago: the date");
  assert.equal(dayLabel(at("2026-11-26T08:00:00"), now - 7 * 86_400_000), "Today");
  assert.equal(dayLabel(at("2026-10-03T08:00:00"), now), "Oct 3 Saturday");
  assert.equal(dayLabel(at("2025-11-26T08:00:00"), now), "Nov 26 Wednesday, 2025");
});

test("Singapore's day, whatever the phone's time zone says", () => {
  // 23:30 UTC on the 29th is already the 30th in Singapore.
  assert.equal(dayKey("2026-11-29T23:30:00Z"), "2026-11-30");
  assert.equal(dayLabel("2026-11-29T23:30:00Z", now), "Today");
});

test("Times read like the rest of the chat: 3:42 pm", () => {
  assert.match(timeOf(at("2026-11-30T15:42:00")), /^3:42\s?pm$/u);
  assert.match(timeOf(at("2026-11-30T09:05:00")), /^9:05\s?am$/u);
});
