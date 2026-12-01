import Icon from "./Icon.jsx";

const phaseLine = (duo) => {
  const { view, myTurn, names, them } = duo;
  const name = names[them];
  if (view.phase === "pick") return myTurn ? "pick a word to draw ✎" : `${name} is picking a word…`;
  if (view.phase === "draw") return myTurn ? "draw it, then send ✉" : `${name} is drawing ✎`;
  return myTurn ? "what is it? ♡" : `${name} is guessing…`;
};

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
  status: (duo) => {
    if (!duo.view) return null;
    if (duo.done) {
      const guessed = duo.view.rounds?.filter((round) => round.guessed).length ?? 0;
      return `${guessed} guessed · ${duo.view.points ?? 0} ♡ together`;
    }
    return phaseLine(duo);
  },
  Icon,
  load: () => import("./Game.jsx"),
  credit: "game, words and art original",
};
