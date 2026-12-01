// folded monsters (docs/refactor/TOGETHER.md): a tall paper folded in three. The starter draws a
// head; the partner draws the body seeing only the head's bottom edge (the strip that peeks past the
// fold); the starter draws the legs the same way. Then it unfolds, each of you names the creature
// (both names show together), and it goes into the monster book. The classic folded-paper drawing
// game, written for this app.
import { illegal, other } from "./kit.js";
import { checkDrawing, clipBand } from "./drawing.js";

export const PARTS = ["head", "body", "legs"];
/** Each part's page: 1000 wide × 750 tall units; the whole creature is three of them stacked. */
export const PANEL = 750;
/** The bottom 12% of a part peeks through the fold for the next drawer. */
export const STRIP = 90;
export const NAME_MAX = 24;
/**
 * One part's most (a happy part is ~1–4 KB). While drawing, the state holds at most two parts and
 * their two strips; once unfolded, the three parts alone (strips aren't needed any more): either way
 * under the state's ~100 KB, even if every line were in the strip.
 */
export const LIMITS = { chars: 24_000, strokes: 300, points: 4_500 };

/** A name as kept: spaces tidied, at most NAME_MAX characters (emoji count as one). */
export function cleanName(value) {
  if (typeof value !== "string") return "";
  const tidy = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...tidy].slice(0, NAME_MAX).join("").trim();
}

const naming = (state) => state.phase === "name";

export default {
  id: "folded-monsters",
  kind: "fun",
  title: "folded monsters",
  // Naming happens at the same time on both phones; every move says which part it's for, so a move
  // made against an old paper is still checked properly.
  concurrent: true,
  setup: ({ first }) => ({
    order: [first, other(first), first],
    part: 0,
    phase: "draw",
    strips: [],
    named: { kiriya: false, admin: false },
    secret: { parts: [], names: { kiriya: null, admin: null } },
  }),
  turn(state) {
    if (naming(state)) return Object.keys(state.named).filter((role) => !state.named[role]);
    return state.phase === "draw" ? state.order[state.part] : null;
  },
  move(state, { role, move }) {
    const type = move?.type;
    if (type === "draw") {
      if (naming(state)) illegal("the monster is finished ♡ give it a name");
      if (move.part !== state.part) illegal("that part is already drawn ♡ have a look");
      if (state.order[state.part] !== role) illegal(`they’re drawing the ${PARTS[state.part]} ♡`);
      const drawing = checkDrawing(move.strokes, { height: PANEL, limits: LIMITS });
      const parts = [...state.secret.parts, drawing];
      const part = state.part + 1;
      // What peeks through the fold for the next drawer (nothing needed once it unfolds).
      const strips = part < PARTS.length ? [...state.strips, clipBand(drawing, PANEL - STRIP, PANEL)] : [];
      return { state: { ...state, part, phase: part < PARTS.length ? "draw" : "name", strips, secret: { ...state.secret, parts } } };
    }
    if (type === "name") {
      if (!naming(state)) illegal("finish the monster first ♡");
      const name = cleanName(move.name);
      if (!name) illegal("give it a name ♡");
      const names = { ...state.secret.names, [role]: name };
      const named = { ...state.named, [role]: true };
      const next = { ...state, named, secret: { ...state.secret, names } };
      if (named.kiriya && named.admin) return { state: { ...next, phase: "done" }, done: { won: true, names } };
      return { state: next };
    }
    illegal("that isn’t a folded monsters move");
  },
  view(state, role, { done }) {
    const { secret, ...open } = state;
    // The parts stay folded away until all three are drawn; the names until both are given.
    const unfolded = done || naming(state) || state.phase === "done";
    return {
      ...open,
      parts: unfolded ? secret.parts : null,
      names: done ? secret.names : null,
      myName: secret.names[role] ?? null,
    };
  },
  // Stopped from the ⋯ menu: a finished creature still goes in the book, with any names it has.
  end: (state) => (naming(state) ? { won: true, names: state.secret.names } : { won: false }),
  notify({ state, by, to, names, what, done }) {
    const from = names[by] ?? "they";
    if (what === "start") {
      return {
        title: `${from} wants to draw a folded monster ♡`,
        body: to === state.order[0] ? "you draw the head first ✎" : `${from} is drawing a head, you’ll draw the body ✎`,
      };
    }
    if (what === "done") {
      const theirs = done?.names?.[by];
      return { title: "folded monsters", body: theirs ? `${from} calls it “${theirs}” ♡ come see it in the monster book` : `your monster is in the book ♡` };
    }
    if (naming(state)) return { title: "your monster is finished ✨", body: "come unfold it and give it a name ♡" };
    if (state.phase === "draw" && to === state.order[state.part]) {
      return { title: `${from} folded the paper ✂`, body: `your turn: draw the ${PARTS[state.part]}, join the lines at the fold ♡` };
    }
    return undefined;
  },
};
