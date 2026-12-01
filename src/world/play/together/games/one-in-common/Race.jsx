import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FREEZE_MS, SYMBOLS } from "../../../../../../shared/duo/one-in-common.js";
import { haptic } from "../../../../../lib/native.js";
import { Mark } from "../../DuoStage.jsx";
import Waiting from "../_live/Waiting.jsx";
import { reducedMotion, toLocal, useQuickPoll, useReached, useTimedMove } from "../_live/live.js";
import { Countdown } from "./Bits.jsx";
import Card from "./Card.jsx";
import Results from "./Results.jsx";

// The race (both here, live). Each of you holds a card; one sits in the middle. The first right tap
// the server sees takes the middle card. Then a "who got it" moment: the picture glows, the card
// flies to whoever got it, and the next card turns over for both at the same server moment.
// A wrong tap is a one-second freeze. A tap that lost by a hair comes back "so close".

const GLOW_MS = 600;
const FLY_MS = 420;

export default function Race({ duo }) {
  const { view, me, them, names, here } = duo;
  const move = useTimedMove(duo);
  const themName = (names[them] ?? "them").toLowerCase();
  const playing = view.phase === "play";
  // Without the live connection, look more often while racing (or about to): 2.5 s is too slow.
  useQuickPoll(duo, duo.active && (playing || here), 700);

  // Start the moment you're both here: either phone says "go" (the second is quietly turned away).
  const goSent = useRef(false);
  const [goTries, setGoTries] = useState(0);
  useEffect(() => {
    if (view.phase !== "waiting" || !here || !duo.active || goSent.current) return undefined;
    const timer = setTimeout(async () => {
      goSent.current = true;
      const next = await move({ type: "go" }, { quiet: true });
      // Didn't go through (and the other phone didn't start it either): try again in a moment.
      if (!next)
        setTimeout(() => {
          goSent.current = false;
          setGoTries((n) => n + 1);
        }, 1500);
    }, 900);
    return () => clearTimeout(timer);
  }, [view.phase, here, duo.active, move, goTries]);

  // When the middle card opens, on this phone's clock.
  const goAt = playing ? toLocal(view.goAt) : null;
  const open = useReached(goAt) && playing;
  const firstCard = view.round === 1;
  useEffect(() => {
    if (open && firstCard) haptic("medium");
  }, [open, firstCard]);

  // Taps: right ones wait for the server; a wrong one freezes this phone for a second.
  const [tapped, setTapped] = useState(null); // { round, symbol, right }
  const tappedRef = useRef(null);
  tappedRef.current = tapped;
  const viewRef = useRef(view);
  viewRef.current = view;
  const [frozenUntil, setFrozenUntil] = useState(0);
  const thawed = useReached(frozenUntil || null);
  const frozen = !thawed;

  // "Who got it": a new entry in the log since last time.
  const [moment, setMoment] = useState(null);
  const finalFlight = useRef(false);
  const lastRound = useRef(view.last?.round ?? 0);
  const heldBefore = useRef(view.hands?.[me] ?? null);
  // (Before paint, so the new board never flashes before its moment.)
  useLayoutEffect(() => {
    const last = view.last;
    if (!last || last.round <= lastRound.current) {
      heldBefore.current = view.hands?.[me] ?? null;
      return;
    }
    lastRound.current = last.round;
    const mine = last.by === me;
    const close = !mine && tappedRef.current?.round === last.round && tappedRef.current.right;
    const ahead = view.goAt == null ? GLOW_MS + FLY_MS : toLocal(view.goAt) - Date.now();
    const quick = ahead < GLOW_MS + FLY_MS - 150 || reducedMotion();
    // The last card's flight holds the result back (a ref, so this commit's reveal check sees it).
    finalFlight.current = duo.done && !quick;
    setMoment({ ...last, card: view.hands[last.by], before: heldBefore.current, close, stage: quick ? "flash" : "glow" });
    heldBefore.current = view.hands[me];
    haptic(mine ? "success" : "light");
  }, [view.last?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!moment) return undefined;
    const next = moment.stage === "glow" ? ["fly", GLOW_MS] : moment.stage === "fly" ? [null, FLY_MS] : [null, 1100];
    const timer = setTimeout(() => {
      if (!next[0]) finalFlight.current = false;
      setMoment((now) => (now && next[0] ? { ...now, stage: next[0] } : null));
    }, next[1]);
    return () => clearTimeout(timer);
  }, [moment?.stage, moment?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  // VoiceOver: who took each card, and when the next one turns over.
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!moment || moment.stage === "fly") return;
    const name = SYMBOLS[moment.symbol]?.name ?? "it";
    const score = `you ${view.taken[me]}, ${themName} ${view.taken[them]}`;
    setSaid(moment.by === me ? `you got it, the ${name}. ${score}` : `${themName} got it, the ${name}${moment.close ? ", a hair faster" : ""}. ${score}`);
  }, [moment?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  // The finish: the frame holds the result (holdsReveal) until the last card has flown, then pops
  // it and celebrates on the winner's phone from their card.
  const mineSlot = useRef(null);
  const origin = useRef(null);
  useLayoutEffect(() => {
    const box = mineSlot.current?.getBoundingClientRect();
    if (box) origin.current = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  useEffect(() => {
    if (!duo.done || duo.revealed !== false || finalFlight.current) return;
    duo.reveal?.(origin.current);
  }, [duo.done, duo.revealed, moment?.stage]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new round clears the last tap.
  useEffect(() => {
    if (tapped && tapped.round !== view.round) setTapped(null);
  }, [view.round]); // eslint-disable-line react-hooks/exhaustive-deps

  if (duo.done && !(moment && moment.stage !== "flash")) return <Results duo={duo} />;

  if (view.phase === "waiting") {
    // (The headline above says who's here; the panel says what happens next.)
    return here ? (
      <Waiting duo={duo} title="get ready…" line="the first card turns over in a moment" />
    ) : (
      <Waiting duo={duo} title="starts when you’re both here" line={`${themName} got a little ping ♡`} />
    );
  }

  const middle = view.centre;
  const hand = view.hands[me];
  const inMoment = moment && (moment.stage === "glow" || moment.stage === "fly");
  const pendingRight = tapped?.round === view.round && tapped.right;
  const canTap = duo.active && playing && open && !frozen && !pendingRight && here && !inMoment;

  const tap = async (symbol) => {
    if (!canTap) return;
    const round = view.round;
    const right = hand.symbols.includes(symbol) && middle.symbols.includes(symbol);
    if (!right) {
      setFrozenUntil(Date.now() + FREEZE_MS);
      setTapped({ round, symbol, right: false });
      haptic("warning");
      move({ type: "tap", round, symbol }, { quiet: true });
      return;
    }
    setTapped({ round, symbol, right: true });
    haptic("light");
    const next = await move({ type: "tap", round, symbol }, { quiet: true });
    // Turned away but the card is still there (a hiccup): let them tap again.
    if (!next) setTimeout(() => viewRef.current.round === round && setTapped((now) => (now?.round === round ? null : now)), 80);
  };

  // The line between the two cards.
  const emoji = (symbol) => SYMBOLS[symbol]?.emoji ?? "";
  let banner;
  let tone = "plain";
  let mark = null;
  if (moment) {
    tone = moment.by === me ? "me" : "them";
    mark = moment.by;
    banner = moment.by === me ? `you got it ${emoji(moment.symbol)} ✨` : moment.close ? `so close! ${themName} was a hair faster` : `${themName} got it ${emoji(moment.symbol)}`;
  } else if (frozen) {
    tone = "cold";
    banner = "brr ❄ not that one";
  } else if (!open) banner = firstCard ? "get ready…" : "next card…";
  else if (firstCard && !view.log.length) banner = "tap the one in common ♡";
  else banner = `card ${view.round} of ${view.cards}`;

  const wrongSymbol = frozen && tapped && !tapped.right ? tapped.symbol : null;
  const picked = pendingRight ? tapped.symbol : null;
  let centre;
  if (inMoment) {
    // The taken card on top; the next one waits face down beneath it.
    centre = (
      <>
        {middle && <Card card={null} label="the next card, face down" state="under" />}
        <Card key={`m${moment.round}`} card={moment.card} seed={view.seed} label="the card that was in the middle" glow={moment.symbol} glowBy={moment.by} state={moment.stage === "fly" ? `fly-${moment.by === me ? "me" : "them"}` : "won"} />
      </>
    );
  } else if (!open || !middle) {
    centre = (
      <div className="oic__deal">
        <Card card={null} label="the next card, face down" state="waiting" />
        {playing && firstCard && <Countdown at={goAt} />}
      </div>
    );
  } else {
    centre = <Card key={middle.id} card={middle} seed={view.seed} label="the middle card" onTap={tap} disabled={!canTap} picked={picked} wrong={wrongSymbol} state="in" />;
  }
  let mine;
  if (inMoment && moment.by === me && moment.before) {
    mine = <Card key={`b${moment.round}`} card={moment.before} seed={view.seed} owner={me} label="your card" glow={moment.stage === "glow" ? moment.symbol : null} glowBy={me} state={moment.stage === "fly" ? "leave" : undefined} />;
  } else {
    mine = (
      <Card
        key={hand.id}
        card={hand}
        seed={view.seed}
        owner={me}
        label="your card"
        onTap={open ? tap : undefined}
        disabled={!canTap}
        picked={picked}
        wrong={wrongSymbol}
        state={frozen ? "frozen" : moment?.by === me ? "landed" : undefined}
      />
    );
  }

  return (
    <div className="oic" data-me={me} data-mode="race">
      <div className="oic__table">
        <div className="oic__slot" data-slot="middle">
          {centre}
        </div>
        <p className="oic__banner" data-tone={tone} aria-hidden="true" key={banner}>
          {mark && (
            <span className="oic__who" data-owner={mark}>
              <Mark owner={mark} />
            </span>
          )}
          {banner}
        </p>
        <div className="oic__slot" data-slot="mine" ref={mineSlot}>
          {mine}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {frozen ? "not that one, frozen for a second" : open && !inMoment && middle ? `${said ? `${said}. ` : ""}card ${view.round} of ${view.cards} is up` : said}
      </p>
      {!here && duo.active && <Waiting duo={duo} overlay title="paused ♡" line={`the race waits until ${themName} is back`} />}
    </div>
  );
}
