// Sealed signals (round 3e, 2026-11-30): the server can't word their notifications any more, so the
// iPhone's notification extension does, from its own copy of shared/taps.js
// (ios/App/KiriyaShared/KiriyaChatCrypto.swift KiriyaSignals). These checks keep the two the same:
// the words, the buttons (category) and the sound, for each signal and each sender.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { TAPS, answerMode, signalWordsTable, tapByKey, tapCategory, tapLine, tapWords } from "../shared/taps.js";
import { SWIFT_FILE, currentSwiftTable, swiftTable } from "./signal-words-swift.mjs";

const swift = await readFile(SWIFT_FILE, "utf8");
const service = await readFile(new URL("../ios/App/KiriyaNotificationService/KiriyaNotificationService.swift", import.meta.url), "utf8");
const apns = await readFile(new URL("../server/push/apns.js", import.meta.url), "utf8");

// The Swift table, read back the way KiriyaSignals.words reads it.
function swiftEntries() {
  const block = swift.slice(swift.indexOf("static let all"), swift.indexOf("// END signal words"));
  const entries = {};
  for (const line of block.split("\n")) {
    const match = /^\s*("[^"]+"): \[(.*)\],$/.exec(line);
    if (!match) continue;
    entries[JSON.parse(match[1])] = Object.fromEntries([...match[2].matchAll(/("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*")/g)].map(([, k, v]) => [JSON.parse(k), JSON.parse(v)]));
  }
  return entries;
}
// KiriyaSignals.words, as written in Swift.
const swiftWords = (entry, signal, sender, from, answers = null) => {
  const back = answers === signal;
  const responds = answers != null && !back;
  return {
    title: ((back ? entry["back.push"] : responds ? entry["respond.push"] : undefined) ?? entry[`${sender}.push`] ?? entry.push ?? "").replaceAll("{from}", from),
    body: `${entry.kaomoji ?? ""}  ${(back ? entry["back.note"] : undefined) ?? entry[`${sender}.note`] ?? entry.note ?? ""}`,
  };
};
const swiftCategory = (signal, sender) => (signal === "thinking" ? "TAP" : sender === "kiriya" && signal === "hug" ? `TAP_${signal.toUpperCase()}_FOR_JOSH` : `TAP_${signal.toUpperCase()}`);

test("The iPhone's copy of the signal words is exactly shared/taps.js (run scripts/signal-words-swift.mjs --write after changing it)", async () => {
  assert.equal(await currentSwiftTable(), swiftTable());
  assert.deepEqual(Object.keys(swiftEntries()).sort(), TAPS.map((tap) => tap.key).sort());
});

test("A sealed signal's notification reads exactly as the server used to word it, for each of them", () => {
  const entries = swiftEntries();
  for (const tap of TAPS) {
    for (const [sender, from] of [["admin", "Josh"], ["kiriya", "Kiriya"]]) {
      // Fresh, sent back ("Kiriya kissed you back 😘") and responding ("Josh responded with a long hug 🫂").
      for (const answers of [null, tap.key, tap.key === "miss" ? "hug" : "miss"]) {
        const server = tapWords(tapByKey[tap.key], sender, from, { answers });
        assert.deepEqual(swiftWords(entries[tap.key], tap.key, sender, from, answers), { title: server.title, body: `${tap.kaomoji}  ${server.note}` }, `${tap.key} from ${sender} answering ${answers}`);
        if (answers) assert(server.title.includes(from), `${tap.key} answering names who sent it`);
      }
      assert.equal(swiftCategory(tap.key, sender), tapCategory(tap.key, sender), `${tap.key} buttons from ${sender}`);
    }
  }
});

test("The extension gives a sealed signal back its words, sound, buttons and key", async () => {
  // The Swift rules the checks above mirror, as written.
  assert.match(swift, /if signal == "thinking" \{ return "TAP" \}/);
  assert.match(swift, /return sender == "kiriya" && signal == "hug" \? "\\\(base\)_FOR_JOSH" : base/);
  assert.match(swift, /static func sound\(_ signal: String\) -> String \{ "SignalsWidget-\\\(entry\(signal\)\?\["sound"\] \?\? signal\)\.caf" \}/);
  assert.match(apns, /tapSound\(signal\)/, "the same sound files the server names for plain signals");
  for (const piece of ["KiriyaChatCrypto.signal(sealed)", "content.title = words.title", "content.body = words.body", "content.sound =", "content.categoryIdentifier = found.answers == nil ? KiriyaSignals.category(signal, sender: sender) : \"\"", 'info["tap"] = signal'])
    assert(service.includes(piece), piece);
  // Sealing on the phone: the same AAD and plaintext as src/lib/chatCrypto/core.js.
  assert.match(swift, /static func sealTap\(_ signal: String, clientId: String, sender: String, answers: String\? = nil, answering: String\? = nil\)/);
  assert.match(swift, /plain\["re"\] = answers/, "what it answers: re inside the seal");
  assert.match(swift, /plain\["ri"\] = answering/, "which signal exactly: ri inside the seal");
  assert.match(swift, /opened\["re"\] as\? String/);
  assert.match(swift, /forKey: "signalWords"/, "reads the app's latest words");
  assert.match(swift, /aad\("message", sender: sender, kind: "tap"\)/);
  assert.match(swift, /aad\("notify", sender: sender, kind: "tap"\)/);
  assert.match(await readFile(new URL("../ios/App/KiriyaShared/KiriyaShared.swift", import.meta.url), "utf8"), /KiriyaChatCrypto\.sealTap\(kind, clientId: id, sender: sender, answers: answers, answering: answering\)/);
});


test("Each signal reads right on both phones: fresh, sent back, and answered with another", () => {
  const her = { from: "Kiriya", to: "Josh" };
  const him = { from: "Josh", to: "Kiriya" };
  assert.equal(tapLine(tapByKey.thinking, { mine: false, ...him }), "Josh is thinking of you");
  assert.equal(tapLine(tapByKey.thinking, { mine: true, ...him }), "You're thinking about Kiriya");
  assert.equal(tapLine(tapByKey.kiss, { mine: true, ...him }), "You sent Kiriya a kiss");
  assert.equal(tapLine(tapByKey.kiss, { mine: false, answers: "kiss", ...her }), "Kiriya kissed you back");
  assert.equal(tapLine(tapByKey.kiss, { mine: false, answers: "thinking", ...him }), "Josh responded with a kiss");
  assert.equal(tapLine(tapByKey.hug, { mine: false, answers: "miss", ...him }), "Josh responded with a long hug");
  assert.equal(tapLine(tapByKey.hug, { mine: true, answers: "miss", ...him }), "You responded with a long hug");
  assert.equal(tapWords(tapByKey.hug, "admin", "Josh", { answers: "miss" }).title, "Josh responded with a long hug 🫂");
  assert.equal(tapWords(tapByKey.kiss, "kiriya", "Kiriya", { answers: "kiss" }).title, "Kiriya kissed you back 😘");
  assert.equal(answerMode("hug", "nope"), null, "an unknown answer reads as a fresh one");
  for (const tap of TAPS) {
    assert(tap.line?.theirs && tap.line.mine && tap.back?.push && tap.back.note && tap.back.theirs && tap.back.mine && tap.respond?.with, `${tap.key} has all its words`);
    assert.equal(signalWordsTable()[tap.key]["back.push"], tap.back.push);
    assert.equal(signalWordsTable()[tap.key]["respond.push"], `{from} responded with ${tap.respond.with} ${tap.emoji}`);
  }
});

test("The seven offered today, the two retired still readable, and sounds borrowed where new", async () => {
  const { SIGNALS, tapSound } = await import("../shared/taps.js");
  assert.deepEqual(SIGNALS.map((tap) => tap.key), ["thinking", "love", "hug", "kiss", "miss", "night", "eat"]);
  assert.equal(tapByKey.morning.retired, true);
  assert.equal(tapByKey.water.retired, true);
  assert.equal(tapLine(tapByKey.morning, { mine: false, from: "Josh" }), "Josh said good morning", "old signals still read right");
  assert.equal(tapSound("love"), "SignalsWidget-morning.caf");
  assert.equal(tapSound("eat"), "SignalsWidget-water.caf");
  assert.equal(tapSound("hug"), "SignalsWidget-hug.caf");
  assert.equal(signalWordsTable().love.sound, "morning");
});
