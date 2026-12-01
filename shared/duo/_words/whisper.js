// Whisper grid's plain helpers (docs/refactor/TOGETHER.md): the numbers, and whether a clue is fair.
// The rules (shared/duo/whisper-grid.js) and the screen both import this file; the screen checks a
// clue as it's typed, and the server checks it again (also against the word list, for compounds).

export const CARDS = 25;
export const PETALS = 10;
export const BLOOMS = 8;
export const THORNS = 2;
/** Blooms on both keys, so the two of you have 13 different words to find between you. */
export const SHARED_BLOOMS = 3;
export const TOTAL_BLOOMS = 2 * BLOOMS - SHARED_BLOOMS;
export const CLUE_MAX = 20;

/** A typed clue as it's stored: lowercase, trimmed, straight apostrophes. */
export const cleanClue = (raw) =>
  String(raw ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'");

/** Why a clue (already cleaned) isn't one word, or null when it is. */
export function clueShape(clue) {
  if (!clue) return "type one word";
  if (/\s/.test(clue)) return "just one word ♡";
  if (clue.length > CLUE_MAX) return "a shorter word?";
  if (!/^[a-z]+(?:['-][a-z]+)*$/.test(clue)) return "letters only ♡";
  if (clue.replace(/['-]/g, "").length < 2) return "a longer word?";
  return null;
}

/** "kittens" → "kitten", "peaches" → "peach", "puppies" → "puppy": close enough for fairness. */
export function stem(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ches|shes|sses|xes|zes|oes)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

// Endings that only make another form of the same word (sunny, rosy, piglet, farmer, duckling).
const ENDING = /^(?:y|ie|ies|ier|iest|er|ers|est|ed|ing|ings|ish|ly|let|lets|ling|lings|s|es|ful|less|like)$/;
/** Whether `whole` is `part` with one of those endings ("sun" → "sunny", "rose" → "rosy"). */
function derived(whole, part) {
  if (part.length < 3 || whole.length < part.length || whole === part) return false;
  if (whole.length > part.length && whole.startsWith(part)) {
    let rest = whole.slice(part.length);
    if (rest.length > 1 && rest[0] === part.at(-1)) rest = rest.slice(1);
    if (ENDING.test(rest)) return true;
  }
  // A silent e dropped before the ending: rose → rosy, dove → doves is the plural rule's.
  if (part.endsWith("e") && whole.startsWith(part.slice(0, -1))) {
    const rest = whole.slice(part.length - 1);
    if (/^[aeiouy]/.test(rest) && ENDING.test(rest)) return true;
  }
  return false;
}

/**
 * The card a clue gives away, or null. A clue can't be a card (or its plural), and can't be a card
 * joined to another word ("goldfish" for fish, "cup" for cupcake), or the card with an ending
 * ("sunny", "piglet" for pig). With `isWord` (the word list) joins are checked properly ("prose"
 * for rose is fine: "p" isn't a word); without it (the screen, while typing) only the plain cases
 * are caught and the server says the rest.
 */
export function clueClash(clue, cards, isWord = null) {
  const plain = clue.replace(/['-]/g, "");
  const base = stem(plain);
  const joined = (whole, part) => {
    if (!isWord || part.length < 3 || whole === part) return false;
    for (const w of new Set([whole, stem(whole)])) {
      if (w.startsWith(part)) {
        const rest = w.slice(part.length);
        if (rest.length >= 3 && (isWord(rest) || isWord(stem(rest)))) return true;
      }
      if (w.endsWith(part)) {
        const rest = w.slice(0, -part.length);
        if (rest.length >= 3 && isWord(rest)) return true;
      }
    }
    return false;
  };
  for (const card of cards) {
    if (plain === card || base === card || base === stem(card)) return card;
    if (derived(plain, card) || derived(card, plain)) return card;
    if (clue.includes("-") && clue.split("-").some((part) => part === card || stem(part) === card)) return card;
    if (joined(plain, card) || joined(card, plain)) return card;
  }
  return null;
}
