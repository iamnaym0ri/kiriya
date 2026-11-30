// When things were said in the chat (Josh, 2026-11-30): the day above each day's messages, and the
// time beside each message when the chat is slid to the left. The chat keeps Singapore's clock for
// both of them, as it always has.
//
//   Today · Yesterday · the weekday for the rest of the last week ("Saturday") · then the date,
//   "Nov 26 Saturday" (with the year when it isn't this one: "Nov 26 Saturday, 2025").

export const CHAT_TZ = "Asia/Singapore";
const DAY_MS = 86_400_000;

/** The calendar day (YYYY-MM-DD) a moment falls on, in the chat's time zone. */
export const dayKey = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: CHAT_TZ });

/** The label above a day's messages. */
export function dayLabel(iso, now = Date.now()) {
  const day = dayKey(iso);
  const today = dayKey(new Date(now).toISOString());
  const daysAgo = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (daysAgo <= 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  const date = new Date(iso);
  const weekday = date.toLocaleDateString("en-US", { weekday: "long", timeZone: CHAT_TZ });
  if (daysAgo < 7) return weekday;
  const monthDay = date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: CHAT_TZ });
  const year = day.slice(0, 4) !== today.slice(0, 4) ? `, ${day.slice(0, 4)}` : "";
  return `${monthDay} ${weekday}${year}`;
}

/** "3:42 pm": the time a message was sent. */
export const timeOf = (iso) => new Date(iso).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit", timeZone: CHAT_TZ }).toLowerCase();
