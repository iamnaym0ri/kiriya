import Icon from "./Icon.jsx";

const PARTS = ["head", "body", "legs"];

export default {
  id: "folded-monsters",
  kind: "fun",
  mode: "turns",
  order: 20,
  title: "folded monsters",
  blurb: "draw a creature together, folded ✂",
  how: [
    "a paper folded in three: head, body, legs",
    "you only see the edge of the last part peeking past the fold",
    "then it unfolds ✨ you both name it, and it goes in the monster book",
  ],
  /** The frame's big line above the board (kept short: one line on a 375 pt phone). */
  status: (duo) => {
    const { view, myTurn, names, them } = duo;
    if (!view) return null;
    if (view.phase === "draw") return myTurn ? `draw the ${PARTS[view.part]} ✎` : `${names[them]}’s drawing the ${PARTS[view.part]}`;
    return myTurn ? "give it a name ♡" : `waiting for ${names[them]}’s name…`;
  },
  // The finish waits for both names to land on the page before the frame celebrates.
  holdsReveal: true,
  Icon,
  load: () => import("./Game.jsx"),
  credit: "the folded-paper drawing game, written for this app; art original",
};
