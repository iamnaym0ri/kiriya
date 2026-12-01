import Icon from "./Icon.jsx";

const nameOf = (duo) => duo.names?.[duo.them] ?? "them";

export default {
  id: "hush",
  kind: "team",
  mode: "live",
  order: 20,
  title: "hush",
  blurb: "lowest first, without a word",
  how: ["you each get a few numbers, 1–100 · you only see yours", "together, lay every card down, lowest first", "no talking ♡ a low number? play soon. a high one? wait", "3 hearts · clear level 8 together"],
  endText: (duo) => {
    const view = duo.view;
    if (view?.level === 1 && view.phase === "ready") return { label: "leave the hush", confirm: "no cards played yet, so it just goes away. sure?" };
    return { label: "stop here", confirm: `end it for both of you? it counts as ${view?.cleared ?? 0} level${view?.cleared === 1 ? "" : "s"} cleared` };
  },
  // The headline above the board (short: about 26 characters at most).
  status: (duo) => {
    const view = duo.view;
    if (!view) return null;
    const them = nameOf(duo);
    if (!duo.here) return `waiting for ${them} ♡`;
    if (view.phase === "ready") return view.ready[duo.me] ? "you’re ready ♡" : "hold to begin ♡";
    return view.mine?.length ? "shh… lowest first ♡" : `${them} has ${view.theirs} left ♡`;
  },
  // The end headline and the tile's label once played.
  result: (duo) => {
    const result = duo.result;
    if (!result || result.ended === "stopped") return null;
    return result.won ? "all 8 levels together ✨" : `you reached level ${result.level ?? duo.view?.level} ♡`;
  },
  chip: (stats) => (stats.best != null ? `best: level ${stats.best} ♡` : null),
  // The result waits for the last moment (level 8 cleared, or the last heart) — Game.jsx calls duo.reveal.
  holdsReveal: true,
  Icon,
  load: () => import("./Game.jsx"),
  credit: "an original take on cooperative 'play in order without talking' card games; rules text and art original",
};
