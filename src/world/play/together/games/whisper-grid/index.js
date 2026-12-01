import Icon from "./Icon.jsx";

const other = (role) => (role === "kiriya" ? "admin" : "kiriya");

/** The bottom strip's line (the frame adds the nudge and "again"). */
function status(duo) {
  const { view, me, names, result } = duo;
  if (!view?.cards || !me) return null;
  const themName = names[other(me)] ?? "they";
  if (duo.done) {
    if (!result || result.ended) return null;
    if (result.won) return `found them all ♡ ${result.score} ${result.score === 1 ? "petal" : "petals"} left`;
    return `so close ♡ ${result.found} of ${result.total} blooms`;
  }
  if (view.phase === "clue") return view.giver === me ? "one word, one number ♡" : `${themName}’s turn to whisper`;
  if (view.phase === "guess") return view.giver === me ? `${themName} is guessing` : "your turn to guess ✿";
  return null;
}

export default {
  id: "whisper-grid",
  kind: "team",
  mode: "turns",
  order: 20,
  title: "whisper grid",
  blurb: "one-word clues, find the blooms together",
  how: [
    "you each see a secret key: 8 blooms ✿ and 2 thorns",
    "whisper one word and a number; your partner taps the cards it means",
    "a bloom keeps going, a leaf ends the turn, a thorn ends the game",
    "find all 13 blooms before the 10 petals fall",
  ],
  status,
  // The result waits for the last card to turn over (Game.jsx calls duo.reveal).
  holdsReveal: true,
  Icon,
  load: () => import("./Game.jsx"),
  credit: "original noun list; clue check uses the ENABLE2K word list (public domain); game and art original",
};
