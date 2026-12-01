import Icon from "./Icon.jsx";

const nameOf = (duo) => duo.names?.[duo.them] ?? "them";
const secs = (ms) => (ms == null ? "?" : `${(ms / 1000).toFixed(1)} s`);

export default {
  id: "one-in-common",
  kind: "versus",
  mode: "live",
  order: 30,
  title: "one in common",
  blurb: "spot the match before they do",
  how: ["any two cards share exactly one picture", "race: tap it first to win the card", "time trial: 20 cards, whenever you like", "a wrong tap costs you a moment"],
  // Race while they're here, a time trial otherwise (until you pick one yourself).
  options: [
    {
      id: "mode",
      label: "how to play",
      choices: [
        { value: "race", label: "race ⚡" },
        { value: "trial", label: "time trial ⏱" },
      ],
      default: (duo) => (duo.here ? "race" : "trial"),
    },
  ],
  // The lobby's line under the start button (follows the chosen way to play).
  lobbyNote: (duo, options) => {
    const them = nameOf(duo);
    if (options?.mode === "trial") return `play your run now, ${them} plays theirs whenever ♡`;
    return duo.here ? `${them} is here ♡ the race starts right away` : `${them} gets a ping · it starts when you’re both here`;
  },
  // The strip's quiet line on your turn ("no rush" would be wrong in a time trial).
  note: (duo) => {
    const view = duo.view;
    if (view?.mode !== "trial") return null;
    if (view.me.startsAt == null) return "a 3 · 2 · 1, then the clock starts";
    if (view.me.doneAt == null) return "each slip adds 2 s";
    return null;
  },
  // The end headline, with the numbers.
  result: (duo) => {
    const { view, result, me } = duo;
    const them = nameOf(duo);
    if (!view || !result || result.ended === "resigned" || result.winner === "draw") return null;
    const won = result.winner === me;
    if (result.ended === "unfinished") return won ? "you win! ✨" : `${them} wins this one ♡`;
    if (view.mode === "trial") {
      const gap = Math.abs((view.me.time ?? 0) - (view.them.time ?? 0)) / 1000;
      return won ? `you were ${gap.toFixed(1)} s faster! ✨` : `${them} was ${gap.toFixed(1)} s faster ♡`;
    }
    const mine = view.taken?.[me] ?? 0;
    const theirs = view.taken?.[duo.them] ?? 0;
    return won ? `you won ${mine}–${theirs}! ✨` : `${them} got this one, ${theirs}–${mine} ♡`;
  },
  again: (duo) => ({ mode: duo.view?.mode === "trial" ? "trial" : "race" }),
  // What ending early means right now (shared/duo/one-in-common.js `end`).
  endText: (duo) => {
    const view = duo.view;
    const them = nameOf(duo);
    if (view?.mode === "race") {
      if (view.phase !== "play") return { label: "cancel the race", confirm: "nobody has raced yet, so it just goes away. sure?" };
      const mine = view.taken[duo.me];
      const theirs = view.taken[duo.them];
      if (mine === theirs) return { label: "end the race here", confirm: `it’s ${mine}–${theirs}, so it won’t count. end it?` };
      return { label: "end the race here", confirm: mine > theirs ? `you lead ${mine}–${theirs}, so it’s your win. end it?` : `${them} leads ${theirs}–${mine}, so it’s their win. end it?` };
    }
    if (view?.mode === "trial") {
      if (!view.them.started) return { label: "cancel this time trial", confirm: `${them} hasn’t played yet, so it just goes away. sure?` };
      if (view.me.doneAt != null && !view.them.finished)
        return { label: "end it here", confirm: duo.here ? `${them} is playing right now. end it anyway? your time wins` : `${them} started but didn’t finish, so it’s your win. end it?` };
    }
    return null;
  },
  // The headline above the board (short: about 26 characters at most).
  status: (duo) => {
    const view = duo.view;
    if (!view) return null;
    const them = nameOf(duo);
    if (view.mode === "race") {
      if (view.phase === "waiting") return duo.here ? "you’re both here ♡" : `waiting for ${them}…`;
      if (!duo.here) return `${them} stepped away`;
      const mine = view.taken?.[duo.me] ?? 0;
      const theirs = view.taken?.[duo.them] ?? 0;
      return mine + theirs === 0 ? "tap the one in common!" : `you ${mine} · ${them} ${theirs}`;
    }
    if (view.me.startsAt == null) return view.them.started ? (view.them.finished ? `${them} played · your go ♡` : `${them} is playing now`) : "your run is ready ♡";
    if (view.me.doneAt == null) return "go go go! ✨";
    return view.them.started ? `${them} is playing now…` : `waiting for ${them}’s run`;
  },
  // The result waits for the last card to fly (Race.jsx / Trial.jsx call duo.reveal).
  holdsReveal: true,
  Icon,
  load: () => import("./Game.jsx"),
  credit: "rules written for this app after the classic finite-geometry picture deck (a projective plane of order 7); pictures are the phone's own emoji; art original",
};
