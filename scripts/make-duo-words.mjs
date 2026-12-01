// Builds the word lists the word games in play together share (docs/refactor/TOGETHER.md, letter
// garden and whisper grid) from two downloaded files:
//   node scripts/make-duo-words.mjs <enable1.txt> <ldnoobw-en.txt>
// - enable1.txt: the ENABLE2K word list (public domain), https://github.com/dolph/dictionary
// - ldnoobw-en.txt: "List of Dirty, Naughty, Obscene, and Otherwise Bad Words", English (CC BY 4.0),
//   https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words
// Writes shared/duo/_words/enable.js (the words, front-coded into one string) and
// shared/duo/_words/blocked.js (the words no board may spell, rot13 so they don't read off the page).
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const [enablePath, badPath] = process.argv.slice(2);
if (!enablePath || !badPath) {
  console.error("usage: node scripts/make-duo-words.mjs <enable1.txt> <ldnoobw-en.txt>");
  process.exit(2);
}
const MIN = 3;
const MAX = 12;

// Bad words that also hide inside sweet or everyday ones (g-rape, co-coon, spic-e, butt-on, sex-tet,
// the-rapist, a-mong). They're never words in the games, but a board may still have their letters in
// a row. Every other bad word is "strong": no board spells it, so no word holding it can be found.
const SOFT = "anal anus ass boob boobs butt cock cocks coon coons crap cum damn homo horny mong nude poof poon pubes rape raping rapist scat sex smut snatch spic spunk suck sucks tit tits turd".split(" ");
// A few the list doesn't have on their own.
const EXTRA = "chink dyke gook nazi piss retard".split(" ");
// Words scripts/check-leaks.mjs keeps out of anything a browser can download (the list ships to her
// phone): left out, so no future encoding of the list can trip it.
const PRIVATE = /pansexual|panromantic|genderfluid|nonbinary|binder|transtape|pronoun/;

const sha = (text) => createHash("sha256").update(text).digest("hex");
const enableText = await readFile(enablePath, "utf8");
const badText = await readFile(badPath, "utf8");
const lines = (text) => text.split(/\r?\n/).map((line) => line.trim().toLowerCase()).filter(Boolean);

const soft = new Set(SOFT);
const strong = [...new Set([...lines(badText).filter((word) => /^[a-z]+$/.test(word) && word.length >= MIN && word.length <= MAX && !soft.has(word)), ...EXTRA])].sort();
const plural = (word) => (/(s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`);
const softForms = new Set(SOFT.flatMap((word) => [word, plural(word)]));

const dropped = { length: 0, q: 0, strong: [], soft: [], private: 0 };
const words = [];
for (const word of lines(enableText)) {
  if (!/^[a-z]+$/.test(word) || word.length < MIN || word.length > MAX) {
    dropped.length += 1;
    continue;
  }
  // Boards only have "qu" tiles, so a q without its u can never be traced.
  if (/q(?!u)/.test(word)) {
    dropped.q += 1;
    continue;
  }
  // No board ever has these letters in a row, so no word holding them can be found either.
  if (strong.some((bad) => word.includes(bad))) {
    dropped.strong.push(word);
    continue;
  }
  if (softForms.has(word)) {
    dropped.soft.push(word);
    continue;
  }
  if (PRIVATE.test(word)) {
    dropped.private += 1;
    continue;
  }
  words.push(word);
}
words.sort();

// Front coding: each word is a character saying how many letters it shares with the one before
// ("0"–"9", then "A" for 10, "B" for 11), then the letters that differ.
const MARK = "0123456789AB";
let packed = "";
let previous = "";
for (const word of words) {
  let shared = 0;
  while (shared < previous.length && shared < word.length - 1 && word[shared] === previous[shared]) shared += 1;
  packed += MARK[shared] + word.slice(shared);
  previous = word;
}

const rot13 = (text) => text.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const header = (lines) => lines.map((line) => `// ${line}`.trimEnd()).join("\n");

await writeFile(
  new URL("../shared/duo/_words/enable.js", import.meta.url),
  `${header([
    "Every word letter garden accepts (and whisper grid's clue check reads): the ENABLE2K word list",
    "(public domain; https://github.com/dolph/dictionary enable1.txt, sha256",
    `${sha(enableText)}), trimmed by scripts/make-duo-words.mjs to ${MIN}–${MAX} letters, without`,
    "words a board can't spell (q without u), the offensive words in blocked.js, or the few words",
    "scripts/check-leaks.mjs keeps out of public files.",
    `${words.length} words, front-coded: a digit (or A = 10, B = 11) for the letters shared with the word`,
    "before, then the rest. Decode with lexicon.js. Generated; don't edit by hand.",
  ])}\nexport default "${packed}";\n`,
);

await writeFile(
  new URL("../shared/duo/_words/blocked.js", import.meta.url),
  `${header([
    "Words no letter-garden board may spell (shared/duo/_words/garden.js checks every path), from the",
    "English list of LDNOOBW, \"List of Dirty, Naughty, Obscene, and Otherwise Bad Words\" (CC BY 4.0,",
    `https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words, en, sha256`,
    `${sha(badText)}), single words of ${MIN}–${MAX} letters, plus ${EXTRA.length} the list leaves out.`,
    "A few short ones that hide inside sweet words (grape, cocoon, spice, button) are not here: they're",
    "simply never words (scripts/make-duo-words.mjs, SOFT). rot13, so they don't read off the page.",
    "Generated; don't edit by hand.",
  ])}\nexport default "${rot13(strong.join(" "))}";\n`,
);

console.log(`words: ${words.length} (${packed.length} chars packed, ${words.join(" ").length} plain)`);
console.log(`dropped: ${dropped.length} by length, ${dropped.q} q-without-u, ${dropped.strong.length} holding a blocked word, ${dropped.soft.length} soft, ${dropped.private} kept private`);
console.log(`blocked on boards: ${strong.length}`);
if (process.argv.includes("--show")) console.log(`strong drops: ${rot13(dropped.strong.join(" "))}\nsoft drops: ${rot13(dropped.soft.join(" "))}`);
