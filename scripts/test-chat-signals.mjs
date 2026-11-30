// Sealed signals (round 3e, 2026-11-30): the server can't word their notifications any more, so the
// iPhone's notification extension does, from its own copy of shared/taps.js
// (ios/App/KiriyaShared/KiriyaChatCrypto.swift KiriyaSignals). These checks keep the two the same:
// the words, the buttons (category) and the sound, for each signal and each sender.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { TAPS, tapByKey, tapCategory, tapWords } from "../shared/taps.js";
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
const swiftWords = (entry, sender, from) => ({
  title: (entry[`${sender}.push`] ?? entry.push ?? "").replaceAll("{from}", from),
  body: `${entry.kaomoji ?? ""}  ${entry[`${sender}.note`] ?? entry.note ?? ""}`,
});
const swiftCategory = (signal, sender) => (signal === "thinking" ? "TAP" : sender === "kiriya" && signal === "hug" ? `TAP_${signal.toUpperCase()}_FOR_JOSH` : `TAP_${signal.toUpperCase()}`);

test("The iPhone's copy of the signal words is exactly shared/taps.js (run scripts/signal-words-swift.mjs --write after changing it)", async () => {
  assert.equal(await currentSwiftTable(), swiftTable());
  assert.deepEqual(Object.keys(swiftEntries()).sort(), TAPS.map((tap) => tap.key).sort());
});

test("A sealed signal's notification reads exactly as the server used to word it, for each of them", () => {
  const entries = swiftEntries();
  for (const tap of TAPS) {
    for (const [sender, from] of [["admin", "Josh"], ["kiriya", "Kiriya"]]) {
      const server = tapWords(tapByKey[tap.key], sender, from);
      assert.deepEqual(swiftWords(entries[tap.key], sender, from), { title: server.title, body: `${tap.kaomoji}  ${server.note}` }, `${tap.key} from ${sender}`);
      assert.equal(swiftCategory(tap.key, sender), tapCategory(tap.key, sender), `${tap.key} buttons from ${sender}`);
    }
  }
});

test("The extension gives a sealed signal back its words, sound, buttons and key", async () => {
  // The Swift rules the checks above mirror, as written.
  assert.match(swift, /if signal == "thinking" \{ return "TAP" \}/);
  assert.match(swift, /return sender == "kiriya" && signal == "hug" \? "\\\(base\)_FOR_JOSH" : base/);
  assert.match(swift, /static func sound\(_ signal: String\) -> String \{ "SignalsWidget-\\\(signal\)\.caf" \}/);
  assert.match(apns, /SignalsWidget-\$\{signal\}\.caf/, "the same sound files the server names for plain signals");
  for (const piece of ["KiriyaChatCrypto.signal(sealed)", "content.title = words.title", "content.body = words.body", "content.sound =", "content.categoryIdentifier = KiriyaSignals.category", 'info["tap"] = signal'])
    assert(service.includes(piece), piece);
  // Sealing on the phone: the same AAD and plaintext as src/lib/chatCrypto/core.js.
  assert.match(swift, /static func sealTap\(_ signal: String, clientId: String, sender: String\)/);
  assert.match(swift, /aad\("message", sender: sender, kind: "tap"\)/);
  assert.match(swift, /aad\("notify", sender: sender, kind: "tap"\)/);
  assert.match(await readFile(new URL("../ios/App/KiriyaShared/KiriyaShared.swift", import.meta.url), "utf8"), /KiriyaChatCrypto\.sealTap\(kind, clientId: id, sender: sender\)/);
});
