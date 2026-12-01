import Icon from "./Icon.jsx";

const hearts = (tier) => "♡".repeat(tier === "hard" ? 3 : tier === "medium" ? 2 : 1);

/** The frame's big line above the board (kept short: it's one line on a 375 pt phone). */
function headline(duo) {
  const { view, myTurn, names, them } = duo;
  if (!view) return null;
  const name = names[them];
  if (view.phase === "pick") return myTurn ? "pick a word to draw ✎" : `${name}’s picking a word…`;
  if (view.phase === "draw") return myTurn ? `draw “${view.word}” ${hearts(view.tier)}` : `${name}’s drawing ✎`;
  if (view.phase === "guess") return myTurn ? `guess ${name}’s doodle ♡` : `${name}’s guessing…`;
  return null;
}

export default {
  id: "doodle-post",
  kind: "fun",
  mode: "turns",
  order: 10,
  title: "doodle post",
  blurb: "draw it, they guess it ✎",
  how: [
    "pick a word and draw it with a tiny kit",
    "they watch it replay, stroke by stroke, then spell it from the letters",
    "right guesses add up ♡ easy 1, medium 2, hard 3",
    "a give-up ends the run, so see how far you get together",
  ],
  status: headline,
  // The end of a run waits for its little reveal ("it was …") before the frame celebrates.
  holdsReveal: true,
  Icon,
  load: () => import("./Game.jsx"),
  credit: "game, words and art original",
};
