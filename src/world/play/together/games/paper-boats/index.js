import Icon from "./Icon.jsx";

const phrase = (duo) => (duo.names?.[duo.them] ?? "them").toLowerCase();

export default {
  id: "paper-boats",
  kind: "versus",
  mode: "turns",
  order: 42,
  title: "paper boats",
  blurb: "sink their little boats",
  how: ["fold your boats and set them on the pond: drag to move, tap to turn", "take turns throwing one pebble at their pond: splash, bonk, or sunk", "find every one of their boats first to win"],
  options: [
    {
      id: "pond",
      label: "pond",
      choices: [
        { value: "big", label: "big · 8×8" },
        { value: "little", label: "little · 6×6, quick" },
      ],
      default: "big",
    },
  ],
  // "again ♡" keeps the pond you picked.
  again: (duo) => (duo.view?.pond ? { pond: duo.view.pond } : undefined),
  status(duo) {
    const view = duo.view;
    if (!view || !duo.match) return null;
    if (duo.done) {
      const result = duo.result;
      if (result?.ended) return null;
      const throws = view.shots?.[result?.winner]?.length;
      return result?.winner === duo.me ? `you won ✨ in ${throws} throws` : `${phrase(duo)} won this one ♡`;
    }
    if (view.phase === "place") {
      if (!view.ready?.[duo.me]) return view.ready?.[duo.them] ? "your boats, then ready ♡" : "fold your boats ♡";
      return `${phrase(duo)} is folding…`;
    }
    return duo.myTurn ? "your throw ♡" : null;
  },
  load: () => import("./Game.jsx"),
  credit: "classic pen-and-paper sea battle rules; game, pond and boats original",
};
