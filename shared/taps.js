// One-tap "thinking of you" messages (2026-11-24). Sent from the chat, the Home Screen widget, the
// icon's quick actions or a notification, without typing anything. `{from}` is the sender's name.
// `kaomoji` and `note` make the notification's second line (and the widget shows the same kaomoji);
// each signal plays its own sound on the phone (SignalsWidget-<key>.caf, server/push/apns.js).
//
// Each of them says it their own way (Josh, 2026-11-28): `words.admin` is what Josh's signal says on
// her phone (his own words), `words.kiriya` what hers says on his (written in the same spirit, Josh
// approved). They replace `push` / `note` for that sender; the plain `push` / `note` are the
// fallback. The notification's buttons are in the app (ios/App/App/KiriyaNotifications.swift): the
// hug's own button reads "Yess I cann" on her phone and "Hugging u tighterr" on his (`tapCategory`).
//
// Answering a signal (Josh, 2026-11-30: "if replying to a signal it should use reciprocative
// language", and "add a second option to reply with a different signal"). A signal sent in answer
// carries which one it answers, sealed (src/lib/chatCrypto/core.js `re`): the same signal is sent
// *back* ("Kiriya kissed you back"), a different one *responds* ("Josh responded with a long hug").
// Each signal has its chat card lines for both phones (`line`, `back`, `respond`: `theirs` on the
// phone it came to, `mine` on the sender's) and its notification title (`push`, `back.push`;
// responding is "{from} responded with <respond.with> <emoji>"), with the second line its `note`
// (the sender's own words when they have them; `back.note` when sent back).
export const TAPS = Object.freeze([
  {
    key: "thinking", emoji: "♡", kaomoji: "(˘︶˘)♡", label: "thinking of you", push: "{from} is thinking of you ♡", note: "right now, and always",
    words: { admin: { note: "Cause I love you soo much!" }, kiriya: { note: "and I love u moreee🥹" } },
    line: { theirs: "{from} is thinking of you", mine: "You're thinking about {to}" },
    back: { push: "{from} is thinking of you too ♡", note: "always, always", theirs: "{from} is thinking of you too", mine: "You're thinking about {to} too" },
    respond: { with: "a heart" },
  },
  {
    key: "love", emoji: "🩷", kaomoji: "(˘ε˘)♡", label: "I love you", push: "{from} loves you 🩷", note: "more than anything", sound: "morning",
    line: { theirs: "{from} says I love you", mine: "You said I love you to {to}" },
    back: { push: "{from} loves you too 🩷", note: "always and forever", theirs: "{from} loves you too", mine: "You love {to} too" },
    respond: { with: "an \"I love you\"" },
  },
  {
    key: "hug", emoji: "🫂", kaomoji: "(っ´▽`)っ", label: "a big hug", push: "{from} sent you a big hug 🫂", note: "a long, warm squeeze",
    words: { admin: { note: "I'm hugging u now babyy can u feel itt?" }, kiriya: { note: "squeezing u reallyy tightt, hug me backk🥺" } },
    line: { theirs: "{from} sent you a big hug", mine: "You sent {to} a big hug" },
    back: { push: "{from} hugged you back 🫂", note: "even tighter this time", theirs: "{from} hugged you back", mine: "You hugged {to} back" },
    respond: { with: "a long hug" },
  },
  {
    key: "kiss", emoji: "😘", kaomoji: "(˘ ³˘)♥", label: "a kiss", push: "{from} sent you a kiss 😘", note: "mwah",
    words: { admin: { note: "mwaaaaaahhh" }, kiriya: { note: "mwah mwah mwahhh💋" } },
    line: { theirs: "{from} sent you a kiss", mine: "You sent {to} a kiss" },
    back: { push: "{from} kissed you back 😘", note: "mwah right back at you", theirs: "{from} kissed you back", mine: "You kissed {to} back" },
    respond: { with: "a kiss" },
  },
  {
    key: "miss", emoji: "😖", kaomoji: "(｡•︿•｡)", label: "miss you", push: "{from} misses you 😖", note: "wish you were here",
    words: { admin: { note: "Come here babyy🥺❤️" }, kiriya: { note: "hurry back to mee🥺💕" } },
    line: { theirs: "{from} misses you", mine: "You miss {to}" },
    back: { push: "{from} misses you too 😖", note: "so so much", theirs: "{from} misses you too", mine: "You miss {to} too" },
    respond: { with: "an \"I miss you\"" },
  },
  {
    key: "night", emoji: "🌙", kaomoji: "(－ω－)zZ", label: "goodnight", push: "goodnight from {from} 🌙", note: "sleep well, sweet dreams",
    words: { admin: { push: "goodnight my lovee❤️😌", note: "sleeep well" }, kiriya: { push: "nightyy night baby🌙", note: "dream of mee okayy?💤" } },
    line: { theirs: "{from} said goodnight", mine: "You said goodnight to {to}" },
    back: { push: "{from} said goodnight back 🌙", note: "sweet dreams to you too", theirs: "{from} said goodnight back", mine: "You said goodnight back to {to}" },
    respond: { with: "a goodnight" },
  },
  {
    key: "eat", emoji: "🍙", kaomoji: "(˘ω˘)っ🍙", label: "eat something", push: "{from} says: eat something 🍙", note: "a little snack, for me?", sound: "water",
    line: { theirs: "{from} says eat something", mine: "You reminded {to} to eat something" },
    back: { push: "{from} is eating something too 🍙", note: "a bite for you, a bite for me", theirs: "{from} is eating something too", mine: "You're eating something too" },
    respond: { with: "a reminder to eat something" },
  },
  // Retired (Josh, 2026-11-30: "I love you" and "eat something" took their places). Kept so the
  // signals already sent still read right; never offered again (`retired`).
  {
    key: "morning", retired: true, emoji: "☀️", kaomoji: "(＾▽＾)ノ", label: "good morning", push: "good morning from {from} ☀️", note: "have the loveliest day",
    words: { admin: { push: "morning babyyy❤️", note: "sleep well hunn?" }, kiriya: { push: "good morninggg babe☀️🥰", note: "wakey wakeyy, I missed uu" } },
    line: { theirs: "{from} said good morning", mine: "You said good morning to {to}" },
    back: { push: "{from} said good morning back ☀️", note: "have the loveliest day too", theirs: "{from} said good morning back", mine: "You said good morning back to {to}" },
    respond: { with: "a good morning" },
  },
  {
    key: "water", retired: true, emoji: "💧", kaomoji: "(˘▽˘)っ旦", label: "drink some water", push: "{from} says: drink some water 💧", note: "a little sip, for me?",
    words: { kiriya: { note: "stay hydratedd for mee💧" } },
    line: { theirs: "{from} says drink some water", mine: "You reminded {to} to drink water" },
    back: { push: "{from} is drinking water too 💧", note: "a sip for you, a sip for me", theirs: "{from} is drinking water too", mine: "You're drinking water too" },
    respond: { with: "a reminder to drink water" },
  },
]);
/** The seven offered today, in order (the retired ones only read old signals). */
export const SIGNALS = Object.freeze(TAPS.filter((tap) => !tap.retired));

export const tapByKey = Object.fromEntries(TAPS.map((tap) => [tap.key, tap]));
/** The sound a signal plays (ios/App/App/Sounds/SignalsWidget-<sound>.caf): its own, or one it borrows. */
export const tapSound = (key) => `SignalsWidget-${tapByKey[key]?.sound ?? key}.caf`;

/** How a signal answers another: "back" (the same one), "respond" (a different one), or null. */
export const answerMode = (key, answers) => (!answers || !tapByKey[answers] ? null : answers === key ? "back" : "respond");

/**
 * A signal's notification: { title, note }, `{from}` filled in. `answers`: the key of the signal it
 * answers ("Kiriya kissed you back 😘", "Josh responded with a long hug 🫂").
 */
export function tapWords(tap, sender, from = "", { answers = null } = {}) {
  const mode = answerMode(tap?.key, answers);
  const own = tap?.words?.[sender] ?? {};
  if (mode === "back" && tap.back) return { title: tap.back.push.replace("{from}", from), note: tap.back.note };
  if (mode === "respond" && tap.respond) return { title: `${from} responded with ${tap.respond.with} ${tap.emoji}`, note: own.note ?? tap.note };
  return { title: (own.push ?? tap.push).replace("{from}", from), note: own.note ?? tap.note };
}

/**
 * The chat card's line: on the phone it came to ("Josh is thinking of you", "Kiriya kissed you back",
 * "Josh responded with a long hug") and on the sender's ("You're thinking about Kiriya", "You kissed
 * Josh back", "You responded with a long hug").
 */
export function tapLine(tap, { mine, answers = null, from = "", to = "" }) {
  const mode = answerMode(tap?.key, answers);
  const fill = (text) => text.replace("{from}", from).replace("{to}", to);
  if (mode === "back") return fill(mine ? tap.back.mine : tap.back.theirs);
  if (mode === "respond") return mine ? `You responded with ${tap.respond.with}` : `${from} responded with ${tap.respond.with}`;
  return fill(mine ? tap.line.mine : tap.line.theirs);
}

// Signals whose own button reads differently on Josh's phone (her signal to him) than on hers.
const OWN_BUTTON_ON_HIS_PHONE = new Set(["hug"]);

/**
 * The notification category (its buttons) for a signal `sender` sent: ♡ has just "Send one back",
 * every other signal also offers itself straight back. ios/App/App/KiriyaNotifications.swift.
 */
export function tapCategory(key, sender) {
  if (key === "thinking") return "TAP";
  const base = `TAP_${String(key).toUpperCase()}`;
  return sender === "kiriya" && OWN_BUTTON_ON_HIS_PHONE.has(key) ? `${base}_FOR_JOSH` : base;
}

/**
 * Every signal's words as one flat table: { key: { kaomoji, push, note, "admin.push", "admin.note",
 * "kiriya.push", "kiriya.note", "back.push", "back.note", "respond.push", "respond.with" } }. The iPhone's notification extension
 * words sealed signals from it: built in (scripts/signal-words-swift.mjs writes it into
 * KiriyaChatCrypto.swift) and refreshed by the app from this file each time it opens (the App
 * Group's "signalWords"), so a change of words here reaches notifications without a new build.
 */
export function signalWordsTable() {
  const table = {};
  for (const tap of TAPS) {
    const entry = { kaomoji: tap.kaomoji, push: tap.push, note: tap.note, sound: tap.sound ?? tap.key };
    for (const sender of ["admin", "kiriya"]) {
      const own = tap.words?.[sender] ?? {};
      if (own.push) entry[`${sender}.push`] = own.push;
      if (own.note) entry[`${sender}.note`] = own.note;
    }
    if (tap.back) {
      entry["back.push"] = tap.back.push;
      entry["back.note"] = tap.back.note;
    }
    if (tap.respond) {
      entry["respond.push"] = `{from} responded with ${tap.respond.with} ${tap.emoji}`;
      entry["respond.with"] = tap.respond.with;
    }
    table[tap.key] = entry;
  }
  return table;
}
