import { useEffect, useRef, useState } from "react";
import { COLS, ROWS, landingRow } from "../../../../../../shared/duo/four-in-a-row.js";
import { haptic } from "../../../../../lib/native.js";
import "./four.css";

// Four in a row (the reference game for docs/refactor/TOGETHER.md). Press on the board, slide to
// aim (a ghost piece follows above the columns and a faint one shows where it will land), let go to
// drop. Her pieces are pink hearts, his are lilac stars, on both phones. Pieces fall from the aim row
// behind the board's front, through its holes; the winning four glow.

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

const pieceName = (owner) => (owner === "kiriya" ? "heart" : "star");

// The board's front and its holes as one vector shape (a repeated CSS mask drifts by a pixel or two
// across seven columns on a 3× screen). Cells are 100 × 100 in a 700 × 600 box, stretched to the
// board exactly like the grid's cells, so holes and pieces always line up.
const HOLE_R = 41;
const CENTERS = Array.from({ length: COLS * ROWS }, (_, at) => [(at % COLS) * 100 + 50, Math.floor(at / COLS) * 100 + 50]);
const FRONT = `M0 0H700V600H0Z${CENTERS.map(([x, y]) => `M${x - HOLE_R} ${y}a${HOLE_R} ${HOLE_R} 0 1 0 ${HOLE_R * 2} 0a${HOLE_R} ${HOLE_R} 0 1 0 ${-HOLE_R * 2} 0Z`).join("")}`;

function columnLabel(board, col) {
  let hearts = 0;
  let stars = 0;
  for (let row = 0; row < ROWS; row += 1) {
    const owner = board[row * COLS + col];
    if (owner === "kiriya") hearts += 1;
    if (owner === "admin") stars += 1;
  }
  const room = ROWS - hearts - stars;
  const parts = [hearts && `${hearts} ${hearts === 1 ? "heart" : "hearts"}`, stars && `${stars} ${stars === 1 ? "star" : "stars"}`].filter(Boolean);
  return `column ${col + 1}${parts.length ? `, ${parts.join(", ")}` : ", empty"}${room ? `, room for ${room}` : ", full"}`;
}

export default function Game({ duo }) {
  const { view, me, myTurn, pending, names } = duo;
  const board = view?.board ?? [];
  const gridRef = useRef(null);
  const [aim, setAim] = useState(null);
  const pointer = useRef(null);
  // Pieces already on the board when it first showed don't fall in again.
  const known = useRef(null);
  if (known.current === null && board.length) known.current = new Set(board.map((owner, at) => (owner ? at : -1)).filter((at) => at >= 0));
  const [dropping, setDropping] = useState(null);
  const [said, setSaid] = useState("");
  const line = new Set(view?.line ?? []);
  const canPlay = duo.active && myTurn && !pending && dropping == null;

  // Their move arriving: a small tap of the phone, and VoiceOver hears where it went.
  const lastSeen = useRef(view?.last ?? null);
  useEffect(() => {
    if (view?.last == null || view.last === lastSeen.current) return;
    lastSeen.current = view.last;
    const owner = board[view.last];
    if (owner && owner !== me) {
      haptic("light");
      setSaid(`${names[owner]} dropped a ${pieceName(owner)} in column ${(view.last % COLS) + 1}${view.line ? ` and made four in a row` : ""}`);
    }
  }, [view?.last]); // eslint-disable-line react-hooks/exhaustive-deps

  // The column under the finger, measured from the cells themselves (not the board's rim).
  const columnAt = (clientX) => {
    const box = gridRef.current?.getBoundingClientRect();
    if (!box) return null;
    const col = Math.floor(((clientX - box.left) / box.width) * COLS);
    return Math.min(COLS - 1, Math.max(0, col));
  };
  const drop = async (col) => {
    if (!canPlay || col == null) return;
    if (landingRow(board, col) < 0) {
      duo.showError("that column is full ♡");
      haptic("warning");
      return;
    }
    setDropping(col);
    haptic("light");
    await duo.move({ col });
    setDropping(null);
  };
  const onPointerDown = (event) => {
    if (!canPlay || pointer.current != null) return;
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setAim(columnAt(event.clientX));
  };
  const onPointerMove = (event) => {
    if (pointer.current !== event.pointerId) return;
    const col = columnAt(event.clientX);
    if (col !== aim) {
      setAim(col);
      haptic("light");
    }
  };
  const onPointerUp = (event) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    // Let go well below or beside the board: no drop (a way to change your mind).
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left - 24 || event.clientX > box.right + 24 || event.clientY > box.bottom + 40;
    const col = aim;
    setAim(null);
    if (!outside) drop(col);
  };
  const onPointerCancel = () => {
    pointer.current = null;
    setAim(null);
  };

  const ghostCol = aim ?? dropping;
  const previewAt = aim != null && canPlay ? landingRow(board, aim) * COLS + aim : -1;
  return (
    <div className="four" data-can-play={canPlay || undefined}>
      <div className="four__frame">
        <div className="four__aim" aria-hidden="true">
          <div className="four__track">
            {ghostCol != null && (
              <span className="four__ghost" style={{ "--col": ghostCol }}>
                <Piece owner={me} />
              </span>
            )}
          </div>
        </div>
        <div
          className="four__board"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          role="group"
          aria-label={`board. you are ${pieceName(me)}s`}
        >
          <div ref={gridRef} className="four__grid" aria-hidden="true">
            <svg className="four__holes" viewBox="0 0 700 600" preserveAspectRatio="none">
              {CENTERS.map(([x, y]) => (
                <circle key={`${x},${y}`} cx={x} cy={y} r={HOLE_R + 3} />
              ))}
            </svg>
            {Array.from({ length: COLS * ROWS }, (_, at) => {
              const owner = board[at];
              const row = Math.floor(at / COLS);
              const fresh = owner && known.current && !known.current.has(at);
              return (
                <span key={at} className="four__cell">
                  {owner ? (
                    <span
                      className="four__fall"
                      data-fresh={fresh || undefined}
                      data-win={line.has(at) || undefined}
                      data-last={view?.last === at || undefined}
                      style={{ "--row": row }}
                      onAnimationEnd={(event) => event.animationName === "four-drop" && known.current?.add(at)}
                    >
                      <Piece owner={owner} />
                    </span>
                  ) : (
                    at === previewAt && (
                      <span className="four__fall" data-preview>
                        <Piece owner={me} />
                      </span>
                    )
                  )}
                </span>
              );
            })}
          </div>
          <svg className="four__panel" viewBox="0 0 700 600" preserveAspectRatio="none" aria-hidden="true">
            <path d={FRONT} fillRule="evenodd" />
            <g className="four__rims">
              {CENTERS.map(([x, y]) => (
                <circle key={`${x},${y}`} cx={x} cy={y} r={HOLE_R} />
              ))}
            </g>
          </svg>
          {ghostCol != null && canPlay && <div className="four__glow" style={{ "--col": ghostCol }} aria-hidden="true" />}
          {/* VoiceOver and keyboards: one button per column (fingers use the board itself). */}
          <div className="four__columns">
            {Array.from({ length: COLS }, (_, col) => (
              <button key={col} type="button" className="four__column" tabIndex={canPlay ? 0 : -1} aria-label={columnLabel(board, col)} aria-disabled={!canPlay || undefined} onClick={() => drop(col)} />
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
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </div>
  );
}
