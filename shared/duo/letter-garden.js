// letter garden (docs/refactor/TOGETHER.md, words agent): one shared garden of letters; each of you
// plays your own 80-second round whenever you like, tracing words through touching plots. Longer
// words score more; words you both found score for both. When both rounds are in, the gardens are
// compared side by side.
//
// Moves (concurrent: both may play at once; each only touches their own round):
//   { type: "begin" }               start my round (the server stamps the time; the letters appear)
//   { type: "words", words: [..] }  words I found (sent as found and at time-up; repeats are ignored)
//   { type: "done" }                my round is over
//   { type: "settle" }              the other one's round has run out on its own (their phone went away)
// The server refuses words after begin + ROUND_MS + GRACE_MS, and anything not in this garden.
import { ROLES, illegal, other } from "./kit.js";
import blockedWords from "./_words/blocked.js";
import { GRACE_MS, MAX_FOUND, MIN_LETTERS, ROUND_MS, SIZES, plant, scoreOf } from "./_words/garden.js";
import { lexicon, makeLexicon } from "./_words/lexicon.js";

const MAX_BATCH = 60;
const MISSED_SHOWN = 6;
const rot13 = (text) => text.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
let blocked = null;
const blockedLexicon = () => (blocked ??= makeLexicon(rot13(blockedWords).split(" ").sort()));

const freshRound = () => ({ began: null, ended: null, words: [] });
const deadline = (round) => round.began + ROUND_MS + GRACE_MS;

/** Rounds whose time ran out without a "done" (the phone went to sleep) count as over. */
function settle(state, now) {
  let changed = false;
  const rounds = { ...state.rounds };
  for (const role of ROLES) {
    const round = rounds[role];
    if (round.began != null && round.ended == null && now > deadline(round)) {
      rounds[role] = { ...round, ended: round.began + ROUND_MS, ranOut: true };
      changed = true;
    }
  }
  return changed ? { ...state, rounds } : state;
}

function finish(state) {
  if (!ROLES.every((role) => state.rounds[role].ended != null)) return { state };
  const scores = Object.fromEntries(ROLES.map((role) => [role, scoreOf(state.rounds[role].words)]));
  const found = Object.fromEntries(ROLES.map((role) => [role, state.rounds[role].words.length]));
  const winner = scores.kiriya === scores.admin ? "draw" : scores.kiriya > scores.admin ? "kiriya" : "admin";
  return { state, done: { winner, scores, found, total: state.secret.words.length } };
}

/** The best words nobody found: longest first (the garden's hidden treasures), plain plurals left out. */
function missedWords(state) {
  const found = new Set(ROLES.flatMap((role) => state.rounds[role].words));
  const garden = new Set(state.secret.words);
  return state.secret.words
    .filter((word) => !found.has(word) && !(word.endsWith("s") && garden.has(word.slice(0, -1))))
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .slice(0, MISSED_SHOWN);
}

const pronoun = (role) => (role === "kiriya" ? "her" : "his");
const countWords = (n) => `${n} word${n === 1 ? "" : "s"}`;

export default {
  id: "letter-garden",
  kind: "versus",
  title: "letter garden",
  concurrent: true,

  setup({ first, rng, options }) {
    const size = SIZES.includes(Number(options?.size)) ? Number(options.size) : 4;
    const garden = plant({ size, rng, lex: lexicon(), blocked: blockedLexicon() });
    if (!garden) illegal("the garden didn’t grow, try again?");
    return { size, grid: garden.grid, first, rounds: { kiriya: freshRound(), admin: freshRound() }, secret: { words: garden.words } };
  },

  // Who the garden waits on: whoever is mid-round; otherwise whoever hasn't played yet.
  turn(state) {
    const left = ROLES.filter((role) => state.rounds[role].ended == null);
    const playing = left.filter((role) => state.rounds[role].began != null);
    return playing.length ? playing : left;
  },

  move(state, { role, move, now }) {
    const before = state;
    const type = move?.type;
    // `last` remembers what just happened, so the notification goes out once, for a finished round.
    state = { ...settle(state, now), last: { role, type } };
    const round = state.rounds[role];
    const save = (next) => finish({ ...state, rounds: { ...state.rounds, [role]: next } });

    if (type === "begin") {
      if (round.began != null) illegal(round.ended != null ? "you’ve played this garden ♡" : "your round has already started");
      return save({ ...round, began: now });
    }

    if (type === "words") {
      if (round.began == null) illegal("start your round first ♡");
      if (round.ended != null) illegal(round.ranOut ? "time’s up ♡" : "your round is over ♡");
      const words = move.words;
      if (!Array.isArray(words) || !words.length) illegal("no words there");
      if (words.length > MAX_BATCH) illegal("that’s a lot of words at once");
      const garden = new Set(state.secret.words);
      const mine = new Set(round.words);
      const added = [];
      for (const raw of words) {
        const word = typeof raw === "string" ? raw.trim().toLowerCase() : "";
        if (word.length < MIN_LETTERS) illegal(`words need ${MIN_LETTERS} letters or more`);
        if (!garden.has(word)) illegal(`“${word.slice(0, 16)}” isn’t in this garden`);
        if (mine.has(word)) continue;
        mine.add(word);
        added.push(word);
      }
      if (mine.size > MAX_FOUND) illegal("that’s every word you can carry ♡");
      return save({ ...round, words: [...round.words, ...added] });
    }

    if (type === "done") {
      if (round.began == null) illegal("start your round first ♡");
      // Once only (a resend after a lost answer mustn't tell them twice).
      if (before.rounds[role].ended != null) illegal("you’ve played this garden ♡");
      // Ran out just now (the phone slept past the clock): the round closes at the 80 s mark.
      if (round.ended != null) return finish(state);
      return save({ ...round, ended: Math.min(now, round.began + ROUND_MS) });
    }

    if (type === "settle") {
      if (ROLES.every((who) => (state.rounds[who].ended != null) === (before.rounds[who].ended != null))) illegal("still growing ♡");
      return finish(state);
    }

    illegal("that isn’t a letter garden move");
  },

  view(state, role, { done }) {
    const them = other(role);
    const mine = state.rounds[role];
    const shown = (round) => ({ ...round, score: scoreOf(round.words) });
    if (done) {
      return {
        size: state.size,
        grid: state.grid,
        rounds: { [role]: shown(mine), [them]: shown(state.rounds[them]) },
        total: state.secret.words.length,
        missed: missedWords(state),
      };
    }
    // Before your own round the letters stay covered (no peeking), and the other one's words and
    // score stay hidden until both have played: only whether they've started or finished.
    const theirs = state.rounds[them];
    return {
      size: state.size,
      grid: mine.began != null ? state.grid : null,
      rounds: {
        [role]: shown(mine),
        [them]: { began: theirs.began, ended: theirs.ended != null ? true : null, words: null, score: null },
      },
    };
  },

  notify({ state, by, to, names, what, done }) {
    // No notification when a garden is planted: the one that matters comes when the planter has played.
    if (what === "start") return null;
    const byName = names[by] ?? "they";
    if (done) {
      const mine = done.scores[to];
      const theirs = done.scores[by];
      const body =
        done.winner === "draw" ? `a draw, ${mine} each ♡ come see the garden` : done.winner === to ? `you won ${mine} to ${theirs} ✨ come see the garden` : `${byName} won ${theirs} to ${mine} ♡ come see the garden`;
      return { title: "letter garden ♡", body };
    }
    // Only the move that closed their round says so (the engine sends any text we return).
    if (state.last?.role !== by || state.last.type !== "done") return undefined;
    const n = state.rounds[by].words.length;
    return { title: "letter garden ♡", body: `${byName} played ${pronoun(by)} garden${n ? `: ${countWords(n)}` : ""}. your turn ♡` };
  },
};

