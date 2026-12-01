import Icon from "./Icon.jsx";

const nameOf = (duo) => (duo.names?.[duo.them] ?? "them").toLowerCase();

export default {
  id: "hush",
  kind: "team",
  mode: "live",
  order: 20,
  title: "hush",
  blurb: "lowest first, without a word",
  how: ["each level you both get a few numbers, 1 to 100", "lay them all down lowest first, no talking", "tap your lowest card when it feels right", "3 hearts · clear level 8 together to win"],
  endText: (duo) => {
    const view = duo.view;
    if (view?.level === 1 && view.phase === "ready") return { label: "leave the hush", confirm: "no cards played yet, so it just goes away. sure?" };
    return { label: "stop here", confirm: `end it for both of you? it counts as ${view?.cleared ?? 0} level${view?.cleared === 1 ? "" : "s"} cleared` };
  },
  status: (duo) => {
    const view = duo.view;
    if (!view) return null;
    const them = nameOf(duo);
    if (duo.done) {
      const result = duo.result;
      if (result?.ended === "stopped") return `stopped · ${view.cleared} level${view.cleared === 1 ? "" : "s"} cleared`;
      return result?.won ? "all 8 levels together ✨" : `you reached level ${result?.level ?? view.level} together ♡`;
    }
    if (!duo.here) return `waiting for ${them} ♡`;
    if (view.phase === "ready") return view.ready[duo.me] ? `waiting for ${them} to hold ready` : "hold ready together ♡";
    return view.mine?.length ? "lowest first · no talking ♡" : `${them} has ${view.theirs} left · hush ♡`;
  },
  Icon,
  load: () => import("./Game.jsx"),
  credit: "an original take on cooperative 'play in order without talking' card games; rules text and art original",
};
