import Icon from "./Icon.jsx";

/** Names as written (Kiriya, Josh). */
const nameOf = (name) => name ?? "";

export default {
  id: "meet-in-the-middle",
  kind: "team",
  mode: "rounds",
  order: 70,
  title: "meet in the middle",
  Icon,
  blurb: "two words, one middle, say the same one",
  how: ["you both type any word in secret, then both show", "now each types a word between those two: show again, and again", "say the same word to win. fewer rounds is better"],
  // The result waits for the last 3-2-1 and the bloom (Game.jsx calls duo.reveal).
  holdsReveal: true,
  revealWithin: 7500,
  /** The headline above the board while it's being played (the frame says how it ended). */
  status(duo) {
    const view = duo.view;
    if (!view || !duo.match || duo.done) return null;
    const them = nameOf(duo.names[duo.them]);
    if (!view.picked?.[duo.me]) return view.picked?.[duo.them] ? `${them} picked ♡ your word` : "your word ♡";
    return `waiting for ${them}…`;
  },
  load: () => import("./Game.jsx"),
  credit: "a word game friends play aloud, made our own: our matching, our words",
};
