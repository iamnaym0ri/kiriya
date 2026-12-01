import { useEffect, useRef, useState } from "react";
import { COLS, ROWS, landingRow } from "../../../../../../shared/duo/four-in-a-row.js";
import { haptic } from "../../../../../lib/native.js";
import "./four.css";

// Four in a row (the reference game for docs/refactor/TOGETHER.md). Press on the board, slide to
// aim (a ghost piece follows above the columns), let go to drop. Her pieces are pink hearts, his are
// lilac stars, on both phones. New pieces fall in; the winning four glow.

function Piece({ owner }) {
  return (
    <span className="four__piece" data-owner={owner}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {owner === "kiriya" ? (
          <path d="M12 19.5C7.2 16.2 4.5 13.5 4.5 10.3 4.5 8.2 6.1 6.5 8.2 6.5c1.5 0 2.8.8 3.8 2.1 1-1.3 2.3-2.1 3.8-2.1 2.1 0 3.7 1.7 3.7 3.8 0 3.2-2.7 5.9-7.5 9.2z" />
        ) : (
          <path d="M12 4.6l2.1 4.6 5 .5-3.8 3.4 1.1 5-4.4-2.6-4.4 2.6 1.1-5L4.9 9.7l5-.5z" />
        )}
      </svg>
    </span>
  );
}

export default function Game({ duo }) {
  const { view, me, myTurn, pending, names } = duo;
  const board = view?.board ?? [];
  const boardRef = useRef(null);
  const [aim, setAim] = useState(null);
  const pointer = useRef(null);
  // Pieces already on the board when it first showed don't fall in again.
  const known = useRef(null);
  if (known.current === null && board.length) known.current = new Set(board.map((owner, at) => (owner ? at : -1)).filter((at) => at >= 0));
  const [dropping, setDropping] = useState(null);
  const line = new Set(view?.line ?? []);
  const canPlay = duo.active && myTurn && !pending;

  // Their move arriving: a small tap of the phone.
  const lastSeen = useRef(view?.last ?? null);
  useEffect(() => {
    if (view?.last == null || view.last === lastSeen.current) return;
    lastSeen.current = view.last;
    if (board[view.last] && board[view.last] !== me) haptic("light");
  }, [view?.last]); // eslint-disable-line react-hooks/exhaustive-deps

  const columnAt = (clientX) => {
    const box = boardRef.current?.getBoundingClientRect();
    if (!box) return null;
    const col = Math.floor(((clientX - box.left) / box.width) * COLS);
    return col >= 0 && col < COLS ? col : null;
  };
  const drop = async (col) => {
    if (!canPlay || col == null || landingRow(board, col) < 0) {
      if (col != null && landingRow(board, col) < 0) duo.showError("that column is full");
      return;
    }
    setDropping(col);
    haptic("light");
    await duo.move({ col });
    setDropping(null);
  };
  const onPointerDown = (event) => {
    if (!canPlay) return;
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setAim(columnAt(event.clientX));
  };
  const onPointerMove = (event) => {
    if (pointer.current !== event.pointerId) return;
    const col = columnAt(event.clientX);
    if (col !== aim) {
      setAim(col);
      if (col != null) haptic("light");
    }
  };
  const onPointerUp = (event) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    const col = columnAt(event.clientX);
    setAim(null);
    drop(col);
  };
  const onPointerCancel = () => {
    pointer.current = null;
    setAim(null);
  };

  const ghostCol = aim ?? dropping;
  return (
    <div className="four" data-can-play={canPlay || undefined}>
      <div className="four__frame">
        <div className="four__aim" aria-hidden="true">
          {ghostCol != null && (
            <span className="four__ghost" style={{ "--col": ghostCol }}>
              <Piece owner={me} />
            </span>
          )}
        </div>
        <div
          ref={boardRef}
          className="four__board"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          role="grid"
          aria-label={`four in a row board. you are ${me === "kiriya" ? "hearts" : "stars"}`}
        >
          {Array.from({ length: COLS * ROWS }, (_, at) => {
            const owner = board[at];
            const row = Math.floor(at / COLS);
            const fresh = owner && known.current && !known.current.has(at);
            return (
              <span key={at} className="four__cell" data-col={at % COLS} data-aim={(at % COLS === ghostCol && canPlay) || undefined}>
                {owner && (
                  <span
                    className="four__fall"
                    data-fresh={fresh || undefined}
                    data-win={line.has(at) || undefined}
                    data-last={view?.last === at || undefined}
                    style={{ "--rows": row + 1 }}
                    onAnimationEnd={() => known.current?.add(at)}
                  >
                    <Piece owner={owner} />
                  </span>
                )}
              </span>
            );
          })}
          {/* VoiceOver and keyboards: one button per column. */}
          <div className="four__columns">
            {Array.from({ length: COLS }, (_, col) => (
              <button
                key={col}
                type="button"
                className="four__column"
                tabIndex={canPlay ? 0 : -1}
                aria-label={`drop in column ${col + 1}${landingRow(board, col) < 0 ? ", full" : ""}`}
                disabled={!canPlay}
                onClick={(event) => event.detail === 0 && drop(col)}
              />
            ))}
          </div>
        </div>
      </div>
      <p className="four__legend" aria-hidden="true">
        <span data-owner="kiriya">
          <Piece owner="kiriya" /> {me === "kiriya" ? "you" : names.kiriya}
        </span>
        <span data-owner="admin">
          <Piece owner="admin" /> {me === "admin" ? "you" : names.admin}
        </span>
      </p>
    </div>
  );
}
