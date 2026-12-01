import Icon from "./Icon.jsx";

const hearts = (tier) => "♡".repeat(tier === "hard" ? 3 : tier === "medium" ? 2 : 1);

/**
 * The frame's big line above the board (short: one line on a 375 pt phone). While it's their turn,
 * "Josh's drawing…" only when Josh is actually here; otherwise what comes next.
 */
function headline(duo) {
  const { view, myTurn, names, them, here } = duo;
  if (!view) return null;
  const name = names[them];
  if (view.phase === "pick") return myTurn ? "pick a word to draw ✎" : here ? `${name}’s picking a word…` : `${name} picks a word next`;
  if (view.phase === "draw") return myTurn ? `draw “${view.word}” ${hearts(view.tier)}` : here ? `${name}’s drawing ✎` : `${name} draws next ✎`;
  if (view.phase === "guess") return myTurn ? `guess ${name}’s doodle ♡` : here ? `${name}’s guessing…` : `waiting for ${name}’s guess ♡`;
  return null;
}

/** How a run ended, from its result alone (the frame also shows it as "last game" on the next one). */
function ending(duo) {
  const result = duo.result;
  if (!result) return null;
  const score = result.score ?? 0;
  const doodles = result.rounds ?? 0;
  if (!score) return "a little run ♡";
  return `${score} ♡ together · ${doodles} ${doodles === 1 ? "doodle" : "doodles"}`;
}

export default {
  id: "doodle-post",
  kind: "fun",
  mode: "turns",
  order: 10,
  title: "doodle post",
  blurb: "you draw, they guess ✎",
  how: [
    "pick a word and draw it with a tiny kit",
    "they watch it replay, stroke by stroke, then spell it from the letters",
    "right guesses add up ♡ easy 1, medium 2, hard 3",
    "a give-up ends the run, so see how far you get together",
  ],
  status: headline,
  result: ending,
  chip: (stats) => (stats?.best ? `best ${stats.best} ♡` : null),
  // The end of a run waits for its little reveal ("it was …") before the frame celebrates.
  holdsReveal: true,
  Icon,
  load: () => import("./Game.jsx"),
  credit: "game, words and art original",
};
