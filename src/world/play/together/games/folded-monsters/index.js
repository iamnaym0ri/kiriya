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
  status: (duo) => {
    const { view, myTurn, names, them, done } = duo;
    if (!view) return null;
    if (done) return view.parts?.length === 3 ? "a new monster for the book ♡" : null;
    if (view.phase === "draw") return myTurn ? `draw the ${PARTS[view.part]} ✎` : `${names[them]} is drawing the ${PARTS[view.part]}`;
    return myTurn ? "give it a name ♡" : `waiting for ${names[them]}’s name…`;
  },
  Icon,
  load: () => import("./Game.jsx"),
  credit: "the folded-paper drawing game, written for this app; art original",
};
