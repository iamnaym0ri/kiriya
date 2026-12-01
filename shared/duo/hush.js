// hush (docs/refactor/TOGETHER.md): a quiet team game for when you're both here. Level n deals each
// of you n numbers from 1–100; you see only your own. Together, without a word, lay every number
// down lowest first: a tap plays your own lowest card. If the other one was still holding a lower
// number, a heart drifts away and those lower cards are shown and set aside. Three hearts; one comes
// back after levels 3 and 6. Clear level 8 to win. Before every level you both press and hold
// "ready" (the hush). The server holds the true order: plays are serialised (`concurrent`).
// An original take on a cooperative "play in order without talking" card game.
import { illegal, other, ROLES } from "./kit.js";

export const LEVELS = 8;
export const HEARTS = 3;
export const MAX_HEARTS = 5;
export const BONUS_AFTER = [3, 6];
export const HIGHEST = 100;

const both = (make) => ({ kiriya: make("kiriya"), admin: make("admin") });

/** Level `level`'s hands: `level` different numbers each, from one shuffled 1–100. */
export function deal(level, rng) {
  const numbers = new Set();
  while (numbers.size < level * 2) numbers.add(1 + Math.floor(rng() * HIGHEST));
  const list = [...numbers];
  return { kiriya: list.slice(0, level).sort((a, b) => a - b), admin: list.slice(level).sort((a, b) => a - b) };
}

function levelState(state, level, rng) {
  return {
    ...state,
    level,
    phase: "ready",
    ready: both(() => false),
    pile: [],
    missed: [],
    private: deal(level, rng),
  };
}

export default {
  id: "hush",
  kind: "team",
  title: "hush",
  concurrent: true,
  best: "high",
  setup({ rng }) {
    // `event` counts what happened (plays, misses, levels), so both screens can animate each once.
    return levelState({ hearts: HEARTS, cleared: 0, event: 0, last: null }, 1, rng);
  },
  turn(state) {
    if (state.phase === "ready") return ROLES.filter((r) => !state.ready[r]);
    if (state.phase === "play") return ROLES.filter((r) => state.private[r].length > 0);
    return null;
  },
  move(state, { role, move, rng }) {
    const level = move?.level;
    if (!Number.isInteger(level) || level !== state.level) illegal("that level has gone by ♡");
    if (move?.type === "ready") {
      if (state.phase !== "ready") illegal("already playing ♡");
      if (state.ready[role]) illegal("you’re ready ♡");
      const ready = { ...state.ready, [role]: true };
      const go = ready.kiriya && ready.admin;
      const event = state.event + 1;
      return { state: { ...state, ready, event, ...(go ? { phase: "play", last: { type: "begin", level, event } } : {}) } };
    }
    if (move?.type !== "play") illegal("that move didn’t make sense");
    if (state.phase !== "play") illegal("hold ready together first ♡");
    const hand = state.private[role];
    if (!hand.length) illegal("your hand is empty ♡");
    // The screen says which card it meant (its lowest), so a double tap never plays two.
    if (move.card !== hand[0]) illegal("that card is already down ♡");
    const card = hand[0];
    const partner = other(role);
    const lower = state.private[partner].filter((n) => n < card);
    const hands = { [role]: hand.slice(1), [partner]: state.private[partner].filter((n) => n > card) };
    const event = state.event + 1;
    const pile = [...state.pile, { card, by: role }];
    const missed = [...state.missed, ...lower.map((n) => ({ card: n, by: partner, under: card }))];
    const hearts = lower.length ? state.hearts - 1 : state.hearts;
    const last = { type: lower.length ? "miss" : "play", level, card, by: role, lower, event };
    let next = { ...state, private: hands, pile, missed, hearts, event, last };
    if (hearts <= 0) {
      next = { ...next, phase: "over" };
      return { state: next, done: { won: false, score: state.cleared, level, hearts: 0 } };
    }
    if (hands.kiriya.length || hands.admin.length) return { state: next };
    // Level cleared.
    const cleared = level;
    if (cleared >= LEVELS) return { state: { ...next, cleared, phase: "over", last: { ...last, cleared } }, done: { won: true, score: cleared, hearts } };
    const bonus = BONUS_AFTER.includes(cleared) && hearts < MAX_HEARTS;
    const after = levelState({ ...next, cleared, hearts: bonus ? hearts + 1 : hearts }, level + 1, rng);
    // The finished level's pile stays readable for the "level cleared" moment.
    return { state: { ...after, last: { ...last, cleared, bonus, pile, missed } } };
  },
  view(state, role, { done } = {}) {
    const { private: hands, ...rest } = state;
    return {
      ...rest,
      mine: hands[role],
      theirs: hands[other(role)].length,
      // Everything shows at the end.
      ...(done ? { hands } : {}),
    };
  },
  // Stopping early scores the levels cleared. Before a single card was played it just goes away.
  end(state) {
    if (state.level === 1 && state.phase === "ready") return { ended: "abandoned" };
    return { score: state.cleared };
  },
  notify({ by, names, what, done }) {
    const name = names?.[by] ?? "they";
    if (what === "start") return { title: "hush ♡", body: `${name} wants to play hush · come in when you’re both free` };
    if (what === "done" && done) return { title: "hush ♡", body: done.won ? "all 8 levels, together ✨" : `you reached level ${done.level} together ♡ again?` };
    // A live game: no pushes for plays while you're both in it.
    return null;
  },
};
