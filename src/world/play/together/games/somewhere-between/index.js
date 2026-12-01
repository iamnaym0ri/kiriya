import Icon from "./Icon.jsx";

/** Names as written (Kiriya, Josh). */
const nameOf = (name) => name ?? "";

export default {
  id: "somewhere-between",
  kind: "fun",
  mode: "turns",
  order: 60,
  title: "somewhere between",
  Icon,
  blurb: "a clue, a dial, how in sync are we?",
  how: [
    "a card has two ends, like cosy ↔ chaotic, and a hidden spot between them",
    "one of you sees the spot and writes a little clue; the other drags the needle there",
    "closer is more points (4, 3, 2), six rounds, one score for both of you",
  ],
  // The result waits for the last round's dial to land (Game.jsx calls duo.reveal).
  holdsReveal: true,
  revealWithin: 4000,
  /** The headline above the board while it's being played (the frame says how it ended). */
  status(duo) {
    const view = duo.view;
    if (!view || !duo.match || duo.done) return null;
    const giving = view.giver === duo.me;
    if (view.phase === "clue") return giving ? "your clue ♡" : `${nameOf(duo.names[view.giver])} is writing a clue…`;
    return giving ? `${nameOf(duo.names[duo.them])} is guessing…` : "your guess ♡";
  },
  load: () => import("./Game.jsx"),
  credit: "a spectrum-guessing party game, played our own way; all 163 cards written for this app",
};
