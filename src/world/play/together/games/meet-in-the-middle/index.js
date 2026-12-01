import Icon from "./Icon.jsx";

/** Names as written (Kiriya, Josh). */
const nameOf = (name) => name ?? "";

export default {
  id: "meet-in-the-middle",
  kind: "team",
  mode: "rounds",
  order: 70,
  title: "meet in the middle",
  blurb: "two words, one middle, say the same one",
  how: ["you both type any word in secret, then both show", "now each types a word between those two: show again, and again", "say the same word to win. fewer rounds is better"],
  status(duo) {
    const view = duo.view;
    if (!view || !duo.match) return null;
    if (duo.done) {
      const result = duo.result;
      if (result?.ended) return null;
      return result?.won ? `met in ${result.score} round${result.score === 1 ? "" : "s"} ♡` : "ten rounds of almost ♡";
    }
    const mine = view.picked?.[duo.me];
    const theirs = view.picked?.[duo.them];
    if (!mine) return theirs ? `${nameOf(duo.names[duo.them])} has picked · your word ♡` : "your word ♡";
    return `waiting for ${nameOf(duo.names[duo.them])}…`;
  },
  load: () => import("./Game.jsx"),
  credit: "a word game friends play aloud, made our own: our matching, our words",
};
