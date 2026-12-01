// Live ink: while both are in the game, the drawer's strokes stream to the other phone as quick,
// unsaved signals (useDuo's `signal`, over Ably only), so they can watch it appear. The posted
// drawing (a real move) is always the truth; this is only the bonus. Messages ("ink"):
//   { r, i, s }          stroke number i so far (s null: that stroke was dropped)
//   { r, i, s, end: 1 }  stroke number i, finished
//   { r, n }             undo: keep the first n strokes
//   { r, all }           everything so far (the answer to "ink-hello" from someone who just came in)
// `r` names the drawing (a round or a part), so ink from an old one is never mixed in.

export const emptyInk = (r = null) => ({ r, strokes: [], live: null, behind: false });

/** The watcher's picture after one message. `behind` means strokes were missed: ask for them all. */
export function applyInk(state, message) {
  if (!message || message.r == null) return state;
  const base = message.r === state.r ? state : emptyInk(message.r);
  if (Array.isArray(message.all)) return { r: message.r, strokes: message.all.filter(Array.isArray), live: null, behind: false };
  if (Number.isInteger(message.n)) return { ...base, strokes: base.strokes.slice(0, Math.max(0, message.n)), live: null };
  if (!Number.isInteger(message.i) || message.i < 0) return base;
  const behind = base.behind || message.i > base.strokes.length;
  const kept = base.strokes.slice(0, message.i);
  if (message.end && Array.isArray(message.s)) {
    const strokes = [...kept];
    strokes[message.i] = message.s;
    return { ...base, strokes: Array.from(strokes, (stroke) => stroke ?? null).filter(Boolean), live: null, behind };
  }
  return { ...base, strokes: kept, live: Array.isArray(message.s) ? message.s : null, behind };
}

/** What the drawer sends when their strokes change from `before` to `after` (a list of messages). */
export function inkMessages(r, before, after) {
  if (after.length === before.length + 1) return [{ r, i: after.length - 1, s: after.at(-1), end: 1 }];
  if (after.length < before.length) return [{ r, n: after.length }];
  if (after.length !== before.length) return [{ r, all: after }];
  return [];
}
