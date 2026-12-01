import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import PageLoader from "../../../shared/PageLoader.jsx";
import GameSheet from "../games/GameSheet.jsx";
import { useDuo } from "./useDuo.js";
import "./together.css";

// A two-player game, open (docs/refactor/TOGETHER.md). The frame is the same for every game: the
// two of them at the top (scores, whose turn, "here now"), the game's own board in the middle, and
// a strip at the bottom (your turn / their turn + a nudge / the result + "again"). Before the first
// match: how to play and a start button. The game only draws its board: `<Game duo={duo} />`.

const NUDGE_AGAIN_MS = 10 * 60_000;

export default function DuoStage({ card, onClose }) {
  const [shown, setShown] = useState(card);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (card) setShown(card);
    else setMenu(false);
  }, [card]);
  const Game = useMemo(() => (shown ? lazy(shown.load) : null), [shown]);
  return (
    <GameSheet
      open={Boolean(card)}
      title={shown?.title ?? ""}
      onClose={onClose}
      stageClassName="duo-stage"
      trailing={
        shown && (
          <button type="button" className="duo-menu-button" onClick={() => setMenu(true)} aria-label="game menu" aria-haspopup="dialog">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </button>
        )
      }
    >
      {shown && <DuoRoom key={shown.id} card={shown} Game={Game} open={Boolean(card)} menu={menu} onMenu={setMenu} />}
    </GameSheet>
  );
}

function DuoRoom({ card, Game, open, menu, onMenu }) {
  const duo = useDuo(card.id, { enabled: open });
  let body;
  if (duo.loading) body = <PageLoader />;
  else if (duo.failed)
    body = (
      <div className="duo-lobby">
        <p className="duo-lobby__how">couldn’t load the game ♡</p>
        <button type="button" className="duo-button" onClick={duo.retry}>
          try again
        </button>
      </div>
    );
  else if (!duo.match) body = <Lobby duo={duo} card={card} />;
  else if (duo.preview)
    body = (
      <div className="duo-lobby">
        <p className="duo-lobby__how">just peeking ♡ her board stays hers while you look from her side.</p>
      </div>
    );
  else
    body = (
      <Suspense fallback={<PageLoader />}>
        {/* A new match is a new board: nothing carries over from the last one (animations, marks). */}
        <Game key={duo.match.id} duo={duo} card={card} />
      </Suspense>
    );
  return (
    <div className="duo" data-kind={card.kind} data-me={duo.me ?? undefined}>
      <Players duo={duo} card={card} />
      <div className="duo__board">{body}</div>
      {duo.match && <Strip duo={duo} card={card} />}
      {menu && <Menu duo={duo} card={card} onClose={() => onMenu(false)} />}
    </div>
  );
}

/** The two of them: name, score, whose turn (a glow), and a "here" dot on the other one. */
function Players({ duo, card }) {
  const { me, them, names, stats, match } = duo;
  if (!me) return <div className="duo-players" aria-hidden="true" />;
  const team = card.kind !== "versus";
  const waiting = (role) => match?.status === "active" && (match.turn === role || match.turn === "both");
  const seat = (role) => (
    <div className="duo-seat" data-owner={role} data-turn={waiting(role) || undefined} data-side={role === me ? "me" : "them"}>
      <span className="duo-seat__dot" aria-hidden="true">
        {(names[role] ?? "?").slice(0, 1).toUpperCase()}
        {role === them && duo.here && <span className="duo-seat__here" title="here now" />}
      </span>
      <span className="duo-seat__name">{role === me ? "you" : names[role]}</span>
      {!team && <span className="duo-seat__score">{stats?.[role] ?? 0}</span>}
    </div>
  );
  return (
    <div className="duo-players" role="group" aria-label={playersLabel(duo, team)}>
      {seat(me)}
      <div className="duo-players__middle" aria-hidden="true">
        {team ? (
          <span className="duo-players__team">
            {stats?.best != null ? `best ${stats.best}` : "team us"}
            {stats?.streak > 1 ? ` · ${stats.streak} in a row` : ""}
          </span>
        ) : (
          <span className="duo-players__vs">{stats?.draws ? `${stats.draws} draw${stats.draws === 1 ? "" : "s"}` : "vs"}</span>
        )}
      </div>
      {seat(them)}
    </div>
  );
}

function playersLabel({ me, them, names, stats, here, match, myTurn, theirTurn }, team) {
  const parts = [];
  if (team) parts.push(stats?.best != null ? `you and ${names[them]}, best together ${stats.best}` : `you and ${names[them]}, a team`);
  else parts.push(`score: you ${stats?.[me] ?? 0}, ${names[them]} ${stats?.[them] ?? 0}`);
  if (match?.status === "active") parts.push(myTurn ? "your turn" : theirTurn ? `${names[them]}’s turn` : "");
  if (here) parts.push(`${names[them]} is here now`);
  return parts.filter(Boolean).join(". ");
}

/** Before the first match: what it is, how to play, any options, and the start button. */
function Lobby({ duo, card }) {
  // An option's default may follow the moment (`default: (duo) => …`, e.g. "race" while they're
  // here) until this person picks one themselves.
  const [picked, setPicked] = useState({});
  const options = Object.fromEntries(
    (card.options ?? []).map((option) => [option.id, Object.hasOwn(picked, option.id) ? picked[option.id] : typeof option.default === "function" ? option.default(duo) : (option.default ?? option.choices[0]?.value)]),
  );
  const Icon = card.Icon;
  const themName = duo.names[duo.them] ?? "them";
  const label = card.kind === "versus" ? `challenge ${themName}` : card.kind === "team" ? "start together ♡" : "let’s play ♡";
  return (
    <div className="duo-lobby">
      {Icon && (
        <span className="duo-lobby__art" aria-hidden="true">
          <Icon />
        </span>
      )}
      <h3 className="duo-lobby__title">{card.title}</h3>
      {card.how?.length > 0 && (
        <ul className="duo-lobby__how">
          {card.how.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {(card.options ?? []).map((option) => (
        <div className="duo-choice" role="radiogroup" aria-label={option.label} key={option.id}>
          <span className="duo-choice__label">{option.label}</span>
          <div className="duo-choice__row">
            {option.choices.map((choice) => (
              <button
                type="button"
                key={String(choice.value)}
                role="radio"
                aria-checked={options[option.id] === choice.value}
                className="duo-choice__pill"
                onClick={() => setPicked((now) => ({ ...now, [option.id]: choice.value }))}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className="duo-button duo-button--big" disabled={duo.pending} onClick={() => duo.start(card.options?.length ? options : undefined)}>
        {label}
      </button>
      <p className="duo-lobby__note">
        {card.note?.(duo, options) ?? (card.mode === "live" ? `best when you’re both here · ${themName} gets a notification` : `play whenever you like · ${themName} gets a notification`)}
      </p>
      {duo.error && <p className="duo-lobby__error" role="alert">{duo.error}</p>}
    </div>
  );
}

/** The bottom strip: whose turn, a nudge, the result and "again". */
function Strip({ duo, card }) {
  const { match, names, them, me } = duo;
  // "nudged ♡" turns back into "nudge ♡" once ten minutes have passed, even if nothing else changes.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!match?.nudgedAt) return undefined;
    const left = Date.parse(match.nudgedAt) + NUDGE_AGAIN_MS - Date.now();
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setTick((n) => n + 1), left + 50);
    return () => clearTimeout(timer);
  }, [match?.nudgedAt]);
  const themName = names[them] ?? "them";
  const custom = card.status?.(duo);
  if (duo.error) {
    return (
      <div className="duo-strip" data-tone="error" role="alert">
        <span>{duo.error}</span>
      </div>
    );
  }
  if (duo.preview) {
    return (
      <div className="duo-strip" data-tone="them" role="status">
        <span className="duo-strip__line">just peeking ♡</span>
      </div>
    );
  }
  if (duo.done) {
    return (
      <div className="duo-strip" data-tone="done" role="status">
        <span className="duo-strip__line">{custom ?? resultLine(duo, card)}</span>
        <button type="button" className="duo-button" disabled={duo.pending} onClick={() => duo.start(card.again?.(duo))}>
          again ♡
        </button>
      </div>
    );
  }
  if (duo.myTurn) {
    return (
      <div className="duo-strip" data-tone="you" role="status">
        <span className="duo-strip__line">{custom ?? (match.turn === "both" ? "your move ♡" : "your turn ♡")}</span>
        {duo.here && <span className="duo-strip__here">{themName} is here</span>}
      </div>
    );
  }
  const nudgedRecently = match.nudgedAt && Date.now() - Date.parse(match.nudgedAt) < NUDGE_AGAIN_MS;
  return (
    <div className="duo-strip" data-tone="them" role="status">
      <span className="duo-strip__line">{custom ?? (duo.theirTurn ? `${themName}’s turn` : "…")}</span>
      {duo.here ? (
        <span className="duo-strip__here">{themName} is here ♡</span>
      ) : (
        duo.theirTurn &&
        me && (
          <button type="button" className="duo-button duo-button--soft" disabled={nudgedRecently} onClick={duo.nudge}>
            {nudgedRecently ? "nudged ♡" : "nudge ♡"}
          </button>
        )
      )}
    </div>
  );
}

function resultLine({ result, me, them, names }, card) {
  if (!result) return "finished";
  if (card.kind !== "versus") {
    if (result.ended === "stopped") return typeof result.score === "number" ? `stopped · ${result.score}` : "stopped early";
    const score = typeof result.score === "number" ? ` · ${result.score}` : "";
    return result.won === false ? `so close ♡${score}` : `you did it together ♡${score}`;
  }
  if (result.winner === "draw") return "a draw ♡";
  if (result.ended === "resigned") return result.winner === me ? `${names[them]} gave this one to you ♡` : `you gave this one to ${names[them]}`;
  return result.winner === me ? "you won ✨" : `${names[them]} won this one ♡`;
}

/** The ⋯ menu: how to play, and ending the game early. */
function Menu({ duo, card, onClose }) {
  const [confirming, setConfirming] = useState(false);
  const panel = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, []);
  const themName = duo.names[duo.them] ?? "them";
  // A game may say what ending means right now (`endText: (duo) => ({ label, confirm })`).
  const custom = duo.active ? card.endText?.(duo) : null;
  const endLabel = custom?.label ?? (card.kind === "versus" ? `give up (${themName} wins)` : "end this round");
  useEffect(() => {
    // Escape closes the menu only, not the game behind it (GameSheet listens on the document too).
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="duo-menu" role="dialog" aria-modal="true" aria-label="game menu" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className="duo-menu__panel" ref={panel} tabIndex={-1}>
        <h3>{card.title}</h3>
        {card.how?.length > 0 && (
          <ul className="duo-lobby__how">
            {card.how.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {duo.active &&
          (confirming ? (
            <div className="duo-menu__confirm">
              <span>{custom?.confirm ?? (card.kind === "versus" ? `${themName} gets the win. sure?` : "end it for both of you?")}</span>
              <button
                type="button"
                className="duo-button duo-button--danger"
                onClick={async () => {
                  await duo.end();
                  onClose();
                }}
              >
                yes, end it
              </button>
            </div>
          ) : (
            <button type="button" className="duo-button duo-button--soft" onClick={() => setConfirming(true)}>
              {endLabel}
            </button>
          ))}
        <button type="button" className="duo-button" onClick={onClose}>
          close
        </button>
      </div>
    </div>
  );
}
