import { useEffect, useMemo, useRef, useState } from "react";
import { CLUE_MAX, PETALS, TOTAL_BLOOMS, cleanClue, clueClash, clueShape } from "../../../../../../shared/duo/_words/whisper.js";
import { haptic } from "../../../../../lib/native.js";
import { Mark } from "../../DuoStage.jsx";
import { useDuoSignal } from "../../useDuo.js";
import { Bloom, Petal } from "../_words/Bloom.jsx";
import "./whisper.css";

// whisper grid (docs/refactor/TOGETHER.md): a 5×5 grid of cute nouns and a secret key each. The one
// whose turn it is whispers one word and a number; the other taps cards (tap to lift, tap again to
// pick). Blooms on the whisperer's key keep the turn going, a leaf ends it (a petal falls), a thorn
// ends the game. At the end both keys turn over, and the whispers are kept as a little story.

const other = (role) => (role === "kiriya" ? "admin" : "kiriya");
const lower = (name) => (name ?? "they").toLowerCase();
const HIT_WORD = { bloom: "a bloom ✿", leaf: "a leaf", thorn: "a thorn" };

/** A thorn: a little prickly burr (reads at 14 px, where a stem's thorns don't). */
function Thorn({ className }) {
  const spikes = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 9) * Math.PI * 2;
    const p = (r, da) => `${(12 + r * Math.cos(a + da)).toFixed(2)} ${(12 + r * Math.sin(a + da)).toFixed(2)}`;
    return `M${p(5.6, -0.3)}L${p(11.4, 0)}L${p(5.6, 0.3)}Z`;
  }).join("");
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={spikes} fill="#c2416a" />
      <circle cx="12" cy="12" r="6.6" fill="#d9577f" />
      <circle cx="10.2" cy="10.2" r="1.7" fill="#fff" opacity="0.45" />
    </svg>
  );
}
function Leaf({ className, style }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 20C4 11 10 5 20 4c0 10-6 16-16 16z" fill="currentColor" />
      <path d="M5 19c4-4 8-8 12-12" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.4" strokeLinecap="round" fill="none" />
    </svg>
  );
}

/** Ten petals round a little daisy: the turns you have left. */
function Daisy({ petals }) {
  const fallen = PETALS - petals;
  return (
    <div className="wg-daisy" role="img" aria-label={`${petals} ${petals === 1 ? "petal" : "petals"} left`}>
      <svg viewBox="-50 -50 100 100" aria-hidden="true">
        {Array.from({ length: PETALS }, (_, index) => (
          <g key={index} transform={`rotate(${index * 36})`} className="wg-daisy__petal" data-fallen={index < fallen || undefined}>
            <ellipse cx="0" cy="-28" rx="9" ry="18" />
          </g>
        ))}
        <circle r="14" className="wg-daisy__heart" />
        <text y="5.5" textAnchor="middle" className="wg-daisy__count">
          {petals}
        </text>
      </svg>
    </div>
  );
}

export default function Game({ duo }) {
  const { view, me, names, pending } = duo;
  const them = other(me);
  const [lifted, setLifted] = useState(null);
  const [said, setSaid] = useState("");
  const [theirPeek, setTheirPeek] = useState(null);
  const [fresh, setFresh] = useState(null); // the card just picked, for its little moment
  const [typing, setTyping] = useState(false);
  const done = duo.done;
  const phase = view?.phase;
  const giver = view?.giver;
  const iGive = duo.active && phase === "clue" && giver === me;
  const iGuess = duo.active && phase === "guess" && giver === them;
  const turn = view?.turns?.[view.turns.length - 1] ?? null;
  const picksThisTurn = phase === "guess" ? (turn?.picks.length ?? 0) : 0;
  const found = view ? view.bloomed.filter(Boolean).length : 0;

  // Live bonus: while both are here, the whisperer sees which card the guesser is holding up.
  useDuoSignal(duo, "peek", (at) => setTheirPeek(typeof at === "number" ? at : null));
  useEffect(() => {
    if (iGuess) duo.signal("peek", lifted);
  }, [lifted, iGuess]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "guess") setTheirPeek(null);
    setLifted(null);
  }, [phase, giver]);

  // Opening the game after they guessed your whisper: their picks play back, one by one.
  useEffect(() => {
    const last = view?.turns?.[view.turns.length - 1];
    if (!duo.active || !last || last.giver !== me || !last.picks.length) return undefined;
    const timers = last.picks.map((pick, index) => setTimeout(() => setFresh({ at: pick.at, hit: pick.hit, id: Date.now() + index }), 500 + index * 520));
    return () => timers.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Their moves arriving: a soft tap, and VoiceOver hears what happened.
  const seen = useRef(null);
  useEffect(() => {
    if (!view) return;
    const stamp = { turns: view.turns.length, picks: turn?.picks.length ?? 0 };
    const before = seen.current;
    seen.current = stamp;
    if (!before) return;
    if (stamp.turns > before.turns && turn?.giver === them) {
      haptic("light");
      setSaid(`${names[them]} whispered ${turn.word}, ${turn.count}`);
    } else if (stamp.turns === before.turns && stamp.picks > before.picks && turn?.giver === me) {
      const pick = turn.picks[turn.picks.length - 1];
      haptic(pick.hit === "bloom" ? "light" : "medium");
      setSaid(`${names[them]} picked ${view.cards[pick.at]}: ${HIT_WORD[pick.hit]}`);
      setFresh({ at: pick.at, hit: pick.hit, id: Date.now() });
    }
  }, [view?.turns.length, turn?.picks.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!view?.cards) return null;

  const pick = async (at) => {
    if (!iGuess || pending) return;
    setLifted(null);
    const next = await duo.move({ type: "guess", at });
    if (!next) return;
    const last = next.view.turns[next.view.turns.length - 1]?.picks.at(-1);
    const hit = last?.at === at ? last.hit : null;
    setFresh({ at, hit, id: Date.now() });
    haptic(hit === "bloom" ? "success" : "warning");
    setSaid(`${view.cards[at]}: ${HIT_WORD[hit] ?? "picked"}`);
  };
  const tapCard = (at) => {
    if (!iGuess || pending) return;
    if (view.bloomed[at] || view.tried[giver].includes(at)) {
      duo.showError(view.bloomed[at] ? "that one’s already blooming ♡" : `that one’s a leaf for ${lower(names[giver])} ♡`);
      return;
    }
    if (lifted === at) pick(at);
    else {
      setLifted(at);
      haptic("light");
    }
  };

  return (
    <div className="wg" data-me={me} data-phase={phase} data-guessing={iGuess || undefined} data-typing={(iGive && typing) || undefined} data-done={done || undefined}>
      <p className="wg-sr" aria-live="polite">
        {said}
      </p>
      {done ? <Ending duo={duo} /> : <Header duo={duo} found={found} />}
      <Grid duo={duo} lifted={lifted} theirPeek={iGuess ? null : theirPeek} fresh={fresh} onTap={tapCard} canTap={iGuess && !pending} />
      {!done && (
        <div className="wg-actions">
          {iGive && <Compose duo={duo} typing={typing} onTyping={setTyping} />}
          {iGuess &&
            (lifted != null ? (
              <div className="wg-pickbar">
                <button type="button" className="duo-button duo-button--soft" onClick={() => setLifted(null)}>
                  not this one
                </button>
                <button type="button" className="duo-button duo-button--big wg-pickbar__go" disabled={pending} onClick={() => pick(lifted)}>
                  pick “{view.cards[lifted]}”
                </button>
              </div>
            ) : (
              <div className="wg-pickbar">
                <p className="wg-pickbar__hint">{picksThisTurn ? "another one? or rest here" : "tap a card, then tap again to pick it"}</p>
                {picksThisTurn > 0 && (
                  <button type="button" className="duo-button duo-button--soft" disabled={pending} onClick={() => duo.move({ type: "stop" })}>
                    end my turn
                  </button>
                )}
              </div>
            ))}
          {!iGive && !iGuess && <Waiting duo={duo} />}
        </div>
      )}
      {done && <Story duo={duo} />}
    </div>
  );
}

function Header({ duo, found }) {
  const { view, me, names } = duo;
  const them = other(me);
  const clue = view.phase === "guess" ? view.clue : null;
  const fromThem = clue && view.giver === them;
  return (
    <div className="wg-head">
      <Daisy petals={view.petals} />
      <div className="wg-head__main">
        {clue ? (
          <div className="wg-bubble" data-owner={view.giver}>
            <span className="wg-bubble__from">{fromThem ? `${lower(names[them])} whispers` : "you whispered"}</span>
            <span className="wg-bubble__clue">
              “{clue.word}” <b>{clue.count}</b>
            </span>
          </div>
        ) : null}
        <p className="wg-head__count">
          <strong>{found}</strong> of {TOTAL_BLOOMS} blooms found · {view.petals} {view.petals === 1 ? "petal" : "petals"} left
        </p>
      </div>
    </div>
  );
}

function Grid({ duo, lifted, theirPeek, fresh, onTap, canTap }) {
  const { view, me, names } = duo;
  const them = other(me);
  const done = duo.done;
  const giver = view.giver;
  const lastTurn = view.turns[view.turns.length - 1];
  const thornAt = lastTurn?.ended === "thorn" ? lastTurn.picks.at(-1)?.at : null;
  return (
    <div className="wg-grid" role="group" aria-label="the cards">
      {view.cards.map((word, at) => {
        const mark = view.mine[at];
        const bloomedBy = view.bloomed[at];
        const triedFor = ["kiriya", "admin"].filter((role) => view.tried[role].includes(at));
        // A leaf for this whisperer can't be picked again: it fades. Blooms stay bright (no tapping them either).
        const blocked = !bloomedBy && view.tried[giver]?.includes(at);
        const keys = done && view.keys ? { [me]: view.keys[me][at], [them]: view.keys[them][at] } : null;
        const label = [
          word,
          bloomedBy ? "in bloom" : null,
          !done && mark === "b" ? "a bloom on your key" : null,
          !done && mark === "t" ? "a thorn on your key" : null,
          triedFor.map((role) => `a leaf for ${role === me ? "you" : names[role]}`).join(", ") || null,
          keys ? `yours: ${keyWord(keys[me])}, ${names[them]}’s: ${keyWord(keys[them])}` : null,
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <button
            key={at}
            type="button"
            className="wg-card"
            style={{ "--len": Math.max(4, word.length), "--i": at }}
            data-mark={done ? undefined : mark}
            data-bloomed={bloomedBy || undefined}
            data-blocked={(canTap && blocked) || undefined}
            data-lifted={lifted === at || undefined}
            data-peek={theirPeek === at || undefined}
            data-thorn={thornAt === at || undefined}
            data-fresh={fresh?.at === at ? fresh.hit : undefined}
            data-missed={(keys && !bloomedBy && (keys[me] === "b" || keys[them] === "b")) || undefined}
            aria-pressed={lifted === at}
            aria-label={label}
            disabled={!canTap}
            onClick={() => onTap(at)}
          >
            {bloomedBy && <Bloom tone={bloomedBy === "kiriya" ? 0 : 1} className="wg-card__bloom" />}
            <span className="wg-card__word">{word}</span>
            {!done && !bloomedBy && mark === "b" && <Bloom tone={4} className="wg-card__mark" />}
            {!done && mark === "t" && <Thorn className="wg-card__mark wg-card__mark--thorn" />}
            {triedFor.length > 0 && !bloomedBy && (
              <span className="wg-card__leaves" aria-hidden="true">
                {triedFor.map((role) => (
                  <Leaf key={role} className="wg-card__leaf" style={{ color: role === "kiriya" ? "#ec5f95" : "#6f74d8" }} />
                ))}
              </span>
            )}
            {keys && (
              <span className="wg-card__keys" aria-hidden="true">
                {[me, them].map((role) => (
                  <span key={role} className="wg-card__key" data-owner={role} data-key={keys[role]}>
                    {keys[role] === "b" ? <Bloom tone={role === "kiriya" ? 0 : 1} /> : keys[role] === "t" ? <Thorn /> : <Mark owner={role} />}
                  </span>
                ))}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
const keyWord = (mark) => (mark === "b" ? "bloom" : mark === "t" ? "thorn" : "leaf");

function Compose({ duo, typing, onTyping }) {
  const { view, me } = duo;
  const left = [...view.mine].filter((mark, at) => mark === "b" && !view.bloomed[at]).length;
  const [text, setText] = useState("");
  const [count, setCount] = useState(Math.min(2, left));
  const input = useRef(null);
  const clue = cleanClue(text);
  const problem = text.trim() ? (clueShape(clue) ?? (clueClash(clue, view.cards) ? `too close to “${clueClash(clue, view.cards)}” ♡` : null)) : null;
  const ready = Boolean(clue) && !problem && !duo.pending;
  const blooms = view.cards.filter((_, at) => view.mine[at] === "b" && !view.bloomed[at]);
  const thorns = view.cards.filter((_, at) => view.mine[at] === "t");
  useEffect(() => {
    if (count > left) setCount(Math.max(1, left));
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the keyboard is up there's no room for the grid: a short list of what to aim for instead.
  useEffect(() => () => onTyping(false), [onTyping]);
  const send = async (event) => {
    event.preventDefault();
    if (!ready) return;
    const next = await duo.move({ type: "clue", word: clue, count });
    if (next) {
      haptic("success");
      setText("");
      input.current?.blur();
    }
  };
  const keep = (event) => event.preventDefault(); // tapping − / + keeps the keyboard up
  return (
    <form className="wg-compose" onSubmit={send} data-owner={me}>
      {typing && (
        <div className="wg-aim" aria-hidden="true">
          <p>
            <Bloom tone={4} className="wg-aim__icon" /> {blooms.join(" · ")}
          </p>
          <p data-thorns>
            <Thorn className="wg-aim__icon" /> not {thorns.join(" or ")}
          </p>
        </div>
      )}
      <div className="wg-compose__row">
        <label className="wg-compose__field">
          <span className="wg-sr">your whisper, one word</span>
          <input
            ref={input}
            value={text}
            onChange={(event) => setText(event.target.value.slice(0, CLUE_MAX + 4))}
            onFocus={() => onTyping(true)}
            onBlur={() => onTyping(false)}
            placeholder="one word…"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="send"
            maxLength={CLUE_MAX + 4}
          />
        </label>
        <div className="wg-count" role="group" aria-label={`for ${count} ${count === 1 ? "card" : "cards"}`}>
          <button type="button" onPointerDown={keep} onClick={() => setCount((n) => Math.max(1, n - 1))} disabled={count <= 1} aria-label="fewer">
            −
          </button>
          <output aria-live="polite">{count}</output>
          <button type="button" onPointerDown={keep} onClick={() => setCount((n) => Math.min(left, n + 1))} disabled={count >= left} aria-label="more">
            +
          </button>
        </div>
      </div>
      <button type="submit" className="duo-button duo-button--big wg-compose__send" disabled={!ready} onPointerDown={keep}>
        {clue && !problem ? `whisper “${clue}” · ${count} ♡` : "whisper ♡"}
      </button>
      <p className="wg-compose__hint" data-problem={problem ? true : undefined} role={problem ? "alert" : undefined}>
        {problem ?? `${left} ${left === 1 ? "bloom" : "blooms"} left on your key · avoid the thorns`}
      </p>
    </form>
  );
}

function Waiting({ duo }) {
  const { view, me, names } = duo;
  const them = other(me);
  const clue = view.clue;
  const last = view.turns[view.turns.length - 1];
  if (view.phase === "guess" && view.giver === me && clue)
    return (
      <p className="wg-waiting">
        {lower(names[them])} is guessing your <strong>“{clue.word}” · {clue.count}</strong>
      </p>
    );
  if (!last) return <p className="wg-waiting">{lower(names[them])} goes first · you’ll hear the whisper ♡</p>;
  const blooms = last.picks.filter((pick) => pick.hit === "bloom").length;
  return (
    <p className="wg-waiting">
      {last.giver === me ? "your" : `${lower(names[them])}’s`} <strong>“{last.word}”</strong> found {blooms ? `${blooms} ${blooms === 1 ? "bloom" : "blooms"} ✿` : "a leaf"}
      <br />
      now {lower(names[them])} is thinking of one for you
    </p>
  );
}

function Ending({ duo }) {
  const { view, result, names, me } = duo;
  const them = other(me);
  const banner = useRef(null);
  // The result (and the frame's little celebration) waits for the last card to turn over.
  useEffect(() => {
    if (duo.revealed !== false) return undefined;
    const timer = setTimeout(
      () => {
        const box = banner.current?.getBoundingClientRect();
        duo.reveal?.(box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null);
      },
      matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 24 * 30 + 640,
    );
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const won = result?.won;
  const stopped = result?.ended === "stopped";
  const thorn = result?.thorn != null ? view.cards[result.thorn] : null;
  return (
    <div className="wg-ending" data-won={won || undefined} ref={banner}>
      {won ? (
        <>
          <Bloom tone={0} className="wg-ending__flower" />
          <h3>
            all {TOTAL_BLOOMS} blooms · {result.score} {result.score === 1 ? "petal" : "petals"} left
          </h3>
        </>
      ) : (
        <>
          {thorn && <Thorn className="wg-ending__flower" />}
          <h3>{stopped ? "the round was ended" : thorn ? `“${thorn}” was a thorn` : "out of petals"}</h3>
          <p>
            {result?.found ?? view.bloomed.filter(Boolean).length} of {TOTAL_BLOOMS} blooms found together ♡
          </p>
        </>
      )}
      <p className="wg-ending__legend">
        on each card: left{" "}
        <span data-owner={me}>
          <Mark owner={me} /> your key
        </span>{" "}
        · right{" "}
        <span data-owner={them}>
          <Mark owner={them} /> {lower(names[them])}’s
        </span>
      </p>
    </div>
  );
}

/** The whispers, turn by turn: the keepsake of the game. */
function Story({ duo }) {
  const { view, me, names } = duo;
  const turns = view.turns;
  const name = (role) => (role === me ? "you" : lower(names[role]));
  if (!turns.length) return null;
  return (
    <ol className="wg-story" aria-label="the whispers">
      {turns.map((turn, index) => (
        <li key={index} data-owner={turn.giver}>
          <span className="wg-story__who">
            <Mark owner={turn.giver} />
            {name(turn.giver)}
          </span>
          <span className="wg-story__clue">
            “{turn.word}” · {turn.count}
          </span>
          <span className="wg-story__picks">
            {turn.picks.length ? turn.picks.map((pick) => (
              <span key={pick.at} data-hit={pick.hit}>
                {view.cards[pick.at]}
              </span>
            )) : <span>no picks</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
