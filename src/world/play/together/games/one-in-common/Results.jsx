import { SYMBOLS } from "../../../../../../shared/duo/one-in-common.js";
import Soft from "../_live/Heart.jsx";

// The end of a match, drawn in the board: who won and how. Race: how many cards each took and the
// pictures each found, plus the quickest find. Time trial: both times side by side, slips included.

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

function headline({ result, me, them }, themName, trial) {
  if (!result) return "finished";
  if (result.ended === "resigned") return result.winner === me ? `${themName} gave this one to you ♡` : `you gave this one to ${themName}`;
  if (result.ended === "unfinished") return result.winner === me ? "you win ✨" : `${themName} wins this one ♡`;
  if (result.winner === "draw") return trial ? "a perfect tie ♡" : "a draw ♡";
  if (result.winner === me) return trial ? "you were faster ✨" : "you won ✨";
  if (result.winner === them) return trial ? `${themName} was faster this time ♡` : `${themName} won this one ♡`;
  return "finished";
}

export default function Results({ duo }) {
  const { view, me, them, names, result } = duo;
  const themName = (names[them] ?? "them").toLowerCase();
  const trial = view.mode === "trial";
  const tone = result?.winner === me ? "me" : result?.winner === them ? "them" : "even";
  return (
    <div className="oic-end" data-tone={tone}>
      {tone === "me" && result?.ended !== "resigned" && (
        <span className="oic-end__burst" aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} style={{ "--a": `${i * 30}deg`, "--c": i % 3 === 0 ? "#ffcf5a" : i % 3 === 1 ? "#ec5f95" : "#b9a3e3" }}>
              {i % 2 ? "✦" : "♥"}
            </span>
          ))}
        </span>
      )}
      <p className="oic-end__title">
        <Soft>{headline(duo, themName, trial)}</Soft>
      </p>
      {result?.ended === "called" && <p className="oic-end__note">the race was called early</p>}
      {result?.ended === "unfinished" && <p className="oic-end__note">{result.winner === me ? `${themName} didn’t finish their run` : "your run wasn’t finished"}</p>}
      {trial ? <TrialRows duo={duo} themName={themName} /> : <RaceColumns duo={duo} themName={themName} />}
    </div>
  );
}

function RaceColumns({ duo, themName }) {
  const { view, me, them, result } = duo;
  const log = view.log ?? [];
  const quickest = log.reduce((best, entry) => (best == null || entry.ms < best.ms ? entry : best), null);
  const column = (role) => (
    <div className="oic-end__side" data-owner={role} data-won={result?.winner === role || undefined}>
      <span className="oic-end__count">{view.taken[role]}</span>
      <span className="oic-end__who">{role === me ? "you" : themName}</span>
      <span className="oic-end__found" aria-label={`${role === me ? "you" : themName} found ${log.filter((e) => e.by === role).map((e) => SYMBOLS[e.symbol]?.name).join(", ") || "none"}`}>
        {log
          .filter((entry) => entry.by === role)
          .map((entry) => (
            <span key={entry.round}>{SYMBOLS[entry.symbol]?.emoji}</span>
          ))}
      </span>
    </div>
  );
  return (
    <>
      <div className="oic-end__columns">
        {column(me)}
        <span className="oic-end__vs" aria-hidden="true">
          –
        </span>
        {column(them)}
      </div>
      {quickest && (
        <p className="oic-end__note">
          quickest find: {SYMBOLS[quickest.symbol]?.emoji} in {secs(quickest.ms)} by {quickest.by === me ? "you" : themName}
        </p>
      )}
    </>
  );
}

function TrialRows({ duo, themName }) {
  const { view, me, result } = duo;
  const rows = [
    { role: me, name: "you", time: view.me.time, misses: view.me.misses },
    { role: duo.them, name: themName, time: view.them.time ?? null, misses: view.them.misses ?? 0 },
  ];
  const longest = Math.max(...rows.map((row) => row.time ?? 0), 1);
  const [a, b] = rows;
  const gap = a.time != null && b.time != null ? Math.abs(a.time - b.time) : null;
  return (
    <>
      <div className="oic-end__rows">
        {rows.map((row) => (
          <div className="oic-end__row" data-owner={row.role} data-won={result?.winner === row.role || undefined} key={row.role}>
            <span className="oic-end__who">{row.name}</span>
            <span className="oic-end__bar">
              <span style={{ width: `${row.time == null ? 0 : Math.max(8, (row.time / longest) * 100)}%` }} />
            </span>
            <span className="oic-end__time">{row.time == null ? "didn’t finish" : secs(row.time)}</span>
            <span className="oic-end__slips">{row.time == null ? "" : row.misses ? `${row.misses} slip${row.misses === 1 ? "" : "s"} · +${row.misses * 2} s` : "no slips ✦"}</span>
          </div>
        ))}
      </div>
      {gap != null && result?.winner !== "draw" && <p className="oic-end__note">{gap < 1000 ? `just ${secs(gap)} apart!` : `${secs(gap)} apart`}</p>}
    </>
  );
}
