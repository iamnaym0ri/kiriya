// one in common (docs/refactor/TOGETHER.md): a deck of 57 round cards where any two cards share
// exactly one picture (the points and lines of a projective plane of order 7, built below; 8
// pictures per card). Two ways to play, chosen in the lobby:
//
// - race (live, both here): each of you holds a card and there's one in the middle. Tap the picture
//   your card shares with the middle one: the first right tap the server sees takes the middle card,
//   which becomes your new card. A wrong tap freezes you for a second. 15 middle cards; most wins.
//   It starts once you're both in the game (either phone sends "go"); the server opens each card at
//   `goAt` (its own clock) and turns away taps before then, so a phone that heard about the card a
//   moment late isn't behind.
// - time trial (async): each of you plays the same 20 cards alone, whenever you like. The server
//   stamps the start and the last right tap; every mistake adds 2 s. The lower time wins.
//
// Original rules text and pictures (system emoji); the maths is the classic finite-geometry deck.
import { illegal, other, ROLES, randomInt, shuffled } from "./kit.js";

export const ORDER = 7;
export const PER_CARD = ORDER + 1; // 8
export const DECK_SIZE = ORDER * ORDER + ORDER + 1; // 57
export const RACE_CARDS = 15;
export const TRIAL_CARDS = 20;
export const FREEZE_MS = 1000;
export const PENALTY_MS = 2000;
export const COUNTDOWN_MS = 3000;
/** After a card is taken: the "who got it" moment, then the next card opens for both at once. */
export const NEXT_CARD_MS = 1600;
const MAX_TAPS = 40;

/** 57 cute pictures that draw well as iPhone emoji (all default-emoji code points, Unicode ≤ 12). */
export const SYMBOLS = [
  ["🐱", "cat"], ["🐶", "puppy"], ["🐰", "bunny"], ["🐻", "bear"], ["🐼", "panda"], ["🐨", "koala"],
  ["🐸", "frog"], ["🐥", "chick"], ["🐧", "penguin"], ["🦊", "fox"], ["🐷", "piggy"], ["🐹", "hamster"],
  ["🦄", "unicorn"], ["🐙", "octopus"], ["🐳", "whale"], ["🦋", "butterfly"], ["🐝", "bee"], ["🐞", "ladybug"],
  ["🐢", "turtle"], ["🦔", "hedgehog"], ["🌸", "blossom"], ["🌷", "tulip"], ["🌻", "sunflower"], ["🍀", "clover"],
  ["🌈", "rainbow"], ["⭐", "star"], ["🌙", "moon"], ["🌞", "sun"], ["⛄", "snowman"], ["🍄", "mushroom"],
  ["🍓", "strawberry"], ["🍒", "cherries"], ["🍑", "peach"], ["🍋", "lemon"], ["🍉", "watermelon"], ["🍇", "grapes"],
  ["🥑", "avocado"], ["🍩", "donut"], ["🍪", "cookie"], ["🧁", "cupcake"], ["🍦", "ice cream"], ["🍭", "lollipop"],
  ["🍡", "dango"], ["🍙", "rice ball"], ["🍯", "honey"], ["☕", "cocoa"], ["🎀", "ribbon"], ["🎈", "balloon"],
  ["🔔", "bell"], ["💎", "gem"], ["👑", "crown"], ["🔑", "key"], ["🎵", "music note"], ["💌", "love letter"],
  ["🎨", "paints"], ["🐚", "seashell"], ["🪐", "planet"],
].map(([emoji, name]) => ({ emoji, name }));

/**
 * The deck: 57 cards of 8 picture ids. Points of the plane are (x, y) in Z7×Z7 (ids 0–48), the
 * 7 slopes "at infinity" (49–55) and the vertical direction (56). Lines: y = mx + b plus its
 * slope point, x = c plus the vertical point, and the line at infinity. Two lines meet once.
 */
export const DECK = (() => {
  const n = ORDER;
  const cards = [];
  for (let m = 0; m < n; m += 1)
    for (let b = 0; b < n; b += 1) cards.push([...Array.from({ length: n }, (_, x) => x * n + ((m * x + b) % n)), n * n + m]);
  for (let c = 0; c < n; c += 1) cards.push([...Array.from({ length: n }, (_, y) => c * n + y), n * n + n]);
  cards.push(Array.from({ length: n + 1 }, (_, i) => n * n + i));
  return cards.map((card) => [...card].sort((a, b) => a - b));
})();

/** A small deterministic generator from a 32-bit seed (mulberry32), for things both sides derive. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Which emoji each plane point is in this match (a shuffle from the match's seed, so decks vary). */
function pictureMap(seed) {
  const rng = seeded(seed ^ 0x5eed);
  return shuffled(Array.from({ length: DECK_SIZE }, (_, i) => i), rng);
}
const maps = new Map();
function mapFor(seed) {
  if (!maps.has(seed)) {
    if (maps.size > 32) maps.clear();
    maps.set(seed, pictureMap(seed));
  }
  return maps.get(seed);
}

/** A card's eight picture ids in this match. */
export const cardSymbols = (seed, card) => DECK[card].map((point) => mapFor(seed)[point]);
/** The one picture two cards share (always exactly one). */
export function common(seed, a, b) {
  const mine = new Set(cardSymbols(seed, a));
  return cardSymbols(seed, b).find((symbol) => mine.has(symbol));
}
const showCard = (seed, card) => (card == null ? null : { id: card, symbols: cardSymbols(seed, card) });
const isSymbol = (value) => Number.isInteger(value) && value >= 0 && value < DECK_SIZE;
const both = (make) => ({ kiriya: make("kiriya"), admin: make("admin") });

// ---------- race ----------

function setupRace(rng, seed) {
  const order = shuffled(Array.from({ length: DECK_SIZE }, (_, i) => i), rng);
  return {
    mode: "race",
    seed,
    cards: RACE_CARDS,
    phase: "waiting",
    hands: { kiriya: order[0], admin: order[1] },
    centre: order[2],
    round: 1,
    goAt: null,
    taken: both(() => 0),
    frozen: both(() => 0),
    misses: both(() => 0),
    log: [],
    last: null,
    secret: { pile: order.slice(3, 2 + RACE_CARDS) },
  };
}

function moveRace(state, role, move, now) {
  if (move?.type === "go") {
    // Sent by whichever phone first sees you both here; the other one's "go" is turned away.
    if (state.phase !== "waiting") illegal("already racing ♡");
    return { state: { ...state, phase: "play", goAt: now + COUNTDOWN_MS, startedBy: role } };
  }
  if (move?.type !== undefined && move?.type !== "tap") illegal("that move didn’t make sense");
  if (state.phase !== "play") illegal("wait for you both to be here ♡");
  if (!Number.isInteger(move?.round)) illegal("that move didn’t make sense");
  if (move.round !== state.round) illegal("too slow ♡");
  if (now < state.goAt) illegal("wait for it ♡");
  if (now < state.frozen[role]) illegal("brr, frozen for a second ♡");
  const symbol = move?.symbol;
  if (!isSymbol(symbol)) illegal("tap a picture ♡");
  const mine = cardSymbols(state.seed, state.hands[role]);
  const middle = cardSymbols(state.seed, state.centre);
  if (!mine.includes(symbol) && !middle.includes(symbol)) illegal("tap a picture on the cards ♡");
  if (!mine.includes(symbol) || !middle.includes(symbol)) {
    // A wrong tap: a one-second freeze, kept on the server's clock.
    return { state: { ...state, frozen: { ...state.frozen, [role]: now + FREEZE_MS }, misses: { ...state.misses, [role]: state.misses[role] + 1 } } };
  }
  const taken = { ...state.taken, [role]: state.taken[role] + 1 };
  const entry = { round: state.round, by: role, symbol, card: state.centre, ms: now - state.goAt };
  const next = {
    ...state,
    taken,
    hands: { ...state.hands, [role]: state.centre },
    log: [...state.log, entry],
    last: entry,
    frozen: both(() => 0),
  };
  if (state.round >= state.cards) {
    const winner = taken.kiriya === taken.admin ? "draw" : taken.kiriya > taken.admin ? "kiriya" : "admin";
    return { state: { ...next, phase: "over", goAt: null }, done: { winner, taken, mode: "race" } };
  }
  const [centre, ...pile] = state.secret.pile;
  return { state: { ...next, round: state.round + 1, centre, goAt: now + NEXT_CARD_MS, secret: { pile } } };
}

function viewRace(state, role, done) {
  const { secret, ...rest } = state;
  return {
    ...rest,
    hands: { kiriya: showCard(state.seed, state.hands.kiriya), admin: showCard(state.seed, state.hands.admin) },
    // The first middle card stays face down until the race is on.
    centre: state.phase === "play" ? showCard(state.seed, state.centre) : null,
    left: secret.pile.length + (state.phase === "over" ? 0 : 1),
    done: Boolean(done),
  };
}

// ---------- time trial ----------

const freshRun = () => ({ startsAt: null, step: 0, taps: 0, misses: 0, doneAt: null, time: null });

function setupTrial(rng, seed) {
  const order = shuffled(Array.from({ length: DECK_SIZE }, (_, i) => i), rng);
  return { mode: "trial", seed, cards: TRIAL_CARDS, runs: both(freshRun), secret: { run: order.slice(0, TRIAL_CARDS + 1) } };
}

/** A finished run's time on the server's clock: from the "go" to the last right tap, plus penalties. */
export const runTime = (run) => (run.doneAt == null ? null : run.doneAt - run.startsAt + run.misses * PENALTY_MS);

function moveTrial(state, role, move, now) {
  const run = state.runs[role];
  if (move?.type === "begin") {
    if (run.startsAt != null) illegal("your run has already started ♡");
    return { state: { ...state, runs: { ...state.runs, [role]: { ...run, startsAt: now + COUNTDOWN_MS } } } };
  }
  if (move?.type !== "taps") illegal("that move didn’t make sense");
  if (run.startsAt == null) illegal("start your run first ♡");
  if (run.doneAt != null) illegal("your run is finished ♡");
  const taps = move.taps;
  if (!Array.isArray(taps) || taps.length < 1 || taps.length > MAX_TAPS) illegal("those taps didn’t make sense");
  if (now < run.startsAt) illegal("wait for it ♡");
  const next = { ...run };
  for (const tap of taps) {
    // Each tap carries its number (n) so a batch sent twice never counts twice.
    if (!Number.isInteger(tap?.n) || tap.n < next.taps) continue;
    if (tap.n > next.taps) illegal("some taps went missing, try again");
    if (tap.step !== next.step || !isSymbol(tap.symbol)) illegal("that card has gone by ♡");
    const mine = cardSymbols(state.seed, state.secret.run[next.step]);
    const middle = cardSymbols(state.seed, state.secret.run[next.step + 1]);
    next.taps += 1;
    if (mine.includes(tap.symbol) && middle.includes(tap.symbol)) {
      next.step += 1;
      if (next.step >= state.cards) {
        next.doneAt = now;
        next.time = runTime(next);
        break;
      }
    } else if (mine.includes(tap.symbol) || middle.includes(tap.symbol)) next.misses += 1;
    else illegal("tap a picture on the cards ♡");
  }
  const runs = { ...state.runs, [role]: next };
  const result = { ...state, runs };
  const theirs = runs[other(role)];
  if (next.doneAt != null && theirs.doneAt != null) {
    const times = both((r) => runs[r].time);
    const winner = times.kiriya === times.admin ? "draw" : times.kiriya < times.admin ? "kiriya" : "admin";
    return { state: result, done: { winner, times, misses: both((r) => runs[r].misses), mode: "trial" } };
  }
  return { state: result };
}

function viewTrial(state, role, done) {
  const mine = state.runs[role];
  const theirs = state.runs[other(role)];
  const finished = mine.doneAt != null;
  const cards = (run) => run.map((card) => showCard(state.seed, card));
  return {
    mode: "trial",
    seed: state.seed,
    cards: state.cards,
    me: { ...mine, ...(mine.startsAt != null ? { run: cards(state.secret.run) } : {}) },
    // Their time stays hidden until you've finished yours (only how far along they are shows).
    them: {
      started: theirs.startsAt != null,
      finished: theirs.doneAt != null,
      step: theirs.step,
      ...(done || finished ? { time: theirs.time, misses: theirs.misses } : {}),
    },
    done: Boolean(done),
  };
}

// ---------- the rules ----------

export default {
  id: "one-in-common",
  kind: "versus",
  title: "one in common",
  concurrent: true,
  setup({ rng, options }) {
    const seed = randomInt(rng, 2 ** 31);
    return options?.mode === "trial" ? setupTrial(rng, seed) : setupRace(rng, seed);
  },
  turn(state) {
    if (state.mode === "race") return state.phase === "over" ? null : "both";
    // A time trial waits on whoever is playing now; otherwise on whoever hasn't played yet. So when
    // one finishes, it "becomes" the other's turn and they hear about it.
    const running = ROLES.filter((r) => state.runs[r].startsAt != null && state.runs[r].doneAt == null);
    return running.length ? running : ROLES.filter((r) => state.runs[r].doneAt == null);
  },
  move(state, { role, move, now }) {
    return state.mode === "trial" ? moveTrial(state, role, move, now) : moveRace(state, role, move, now);
  },
  view(state, role, { done } = {}) {
    return state.mode === "trial" ? viewTrial(state, role, done) : viewRace(state, role, done);
  },
  // Ending early. A race is called where it stands: whoever has more cards wins, level means it
  // doesn't count (so a race someone walked away from isn't lost by the one who stayed). A time
  // trial the other hasn't started just goes away; one they started but never finished goes to
  // the one who did finish. Otherwise the one who stops gives the other the win, as usual.
  end(state, { role }) {
    if (state.mode === "race") {
      if (state.phase !== "play") return { winner: null, ended: "abandoned" };
      const { kiriya, admin } = state.taken;
      if (kiriya === admin) return { winner: null, ended: "abandoned" };
      return { winner: kiriya > admin ? "kiriya" : "admin", ended: "called", taken: state.taken, mode: "race" };
    }
    const mine = state.runs[role];
    const theirs = state.runs[other(role)];
    if (theirs.startsAt == null) return { winner: null, ended: "abandoned" };
    if (mine.doneAt != null && theirs.doneAt == null) return { winner: role, ended: "unfinished", mode: "trial" };
    return {};
  },
  notify({ state, by, to, names, what, done }) {
    const name = names?.[by] ?? "they";
    if (what === "start")
      return state.mode === "trial"
        ? { title: "one in common ⏱", body: `${name} sent you a time trial · play it whenever you like ♡` }
        : { title: "one in common ⚡", body: `${name} wants to race you · come in ♡` };
    if (what === "done" && done) {
      if (done.mode === "trial") {
        const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
        const line = `you ${secs(done.times[to])} · ${name} ${secs(done.times[by])}`;
        return { title: done.winner === to ? "you were faster ✨" : done.winner === "draw" ? "a perfect tie ♡" : `${name} was faster this time ♡`, body: line };
      }
      const line = `${done.taken[to]}–${done.taken[by]}`;
      return { title: "one in common", body: done.winner === to ? `you won ${line} ✨ rematch?` : `${name} won ${done.taken[by]}–${done.taken[to]} ♡ rematch?` };
    }
    if (state.mode === "trial" && state.runs[by]?.doneAt != null && state.runs[to]?.doneAt == null)
      return { title: "one in common ⏱", body: `${name} finished the run ♡ your turn, can you beat it?` };
    return null;
  },
};
