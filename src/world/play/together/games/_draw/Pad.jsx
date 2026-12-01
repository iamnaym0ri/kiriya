import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { MARGIN, WIDTH, decodeStroke, encodeStroke, inkUsed, simplify } from "../../../../../../shared/duo/drawing.js";
import { fitCanvas, paintAll, paintStroke } from "./ink.js";
import "./draw.css";

/** Points closer than this (page units, ~1 pt on a phone) to the last one kept are skipped. */
const STEP = 2.5;
/** Points within this of a straight line between their neighbours are dropped at the end of a stroke. */
const TOLERANCE = 0.9;
/** The stroke in progress goes to a watching phone at most this often (signals are ~10 a second). */
const LIVE_MS = 100;

/**
 * The drawing surface for the play-together drawing games. One finger draws (a second is ignored);
 * strokes are recorded straight into the compact form the server keeps (shared/duo/drawing.js), so
 * what you see is exactly what the other phone replays. Finished strokes live on an offscreen layer:
 * each frame copies it and paints only the stroke in progress, so a full page draws as smoothly as an
 * empty one. `ref` gets { undo(), strokes() }.
 */
export default function Pad({ height = 1000, ink = 0, size = 0, eraser = false, disabled = false, initial = null, limits, onChange, onLive, onFull, label = "drawing paper", above = null, children, ref }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const strokes = useRef(initial ? [...initial] : []);
  const layer = useRef({ canvas: null, count: -1 });
  const scale = useRef(1);
  const active = useRef(null);
  const frame = useRef(0);
  const lastEnd = useRef(null);
  const tool = useRef({ ink, size, eraser });
  tool.current = { ink, size, eraser };
  const handlers = useRef({ onChange, onLive, onFull });
  handlers.current = { onChange, onLive, onFull };

  const paint = useCallback(() => {
    frame.current = 0;
    const node = canvas.current;
    if (!node?.width) return;
    const done = layer.current;
    if (!done.canvas) done.canvas = document.createElement("canvas");
    const back = done.canvas;
    if (back.width !== node.width || back.height !== node.height) {
      back.width = node.width;
      back.height = node.height;
      done.count = -1;
    }
    const all = strokes.current;
    const bctx = back.getContext("2d");
    if (done.count < 0 || done.count > all.length) paintAll(bctx, all, scale.current);
    else if (done.count < all.length) {
      bctx.setTransform(scale.current, 0, 0, scale.current, 0, 0);
      for (let i = done.count; i < all.length; i += 1) paintStroke(bctx, decodeStroke(all[i]));
    }
    done.count = all.length;
    const ctx = node.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, node.width, node.height);
    ctx.drawImage(back, 0, 0);
    const now = active.current;
    if (now) {
      ctx.setTransform(scale.current, 0, 0, scale.current, 0, 0);
      paintStroke(ctx, { kit: now.kit, points: now.points });
    }
  }, []);
  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  }, [paint]);

  useLayoutEffect(() => {
    const node = wrap.current;
    const fit = () => {
      const width = node.getBoundingClientRect().width;
      if (!width || !canvas.current) return;
      scale.current = fitCanvas(canvas.current, width, height);
      layer.current.count = -1;
      paint();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [height, paint]);
  useEffect(
    () => () => {
      if (layer.current.canvas) layer.current.canvas.width = layer.current.canvas.height = 0;
    },
    [],
  );

  const changed = () => {
    schedule();
    handlers.current.onChange?.(strokes.current.slice());
  };

  useImperativeHandle(ref, () => ({
    strokes: () => strokes.current.slice(),
    undo() {
      if (active.current || !strokes.current.length) return;
      strokes.current = strokes.current.slice(0, -1);
      layer.current.count = -1;
      changed();
    },
  }));

  // ---------- one finger drawing ----------
  const box = useRef(null);
  const at = (event) => {
    const rect = box.current;
    const x = Math.round(((event.clientX - rect.left) / rect.width) * WIDTH);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * height);
    return [Math.min(WIDTH + MARGIN, Math.max(-MARGIN, x)), Math.min(height + MARGIN, Math.max(-MARGIN, y))];
  };
  const kitNow = () => {
    const { ink: colour, size: thick, eraser: rubbing } = tool.current;
    return (rubbing ? 6 : colour) * 2 + (thick ? 1 : 0);
  };
  const live = (force = false) => {
    const now = active.current;
    if (!now || !handlers.current.onLive) return;
    const t = performance.now();
    if (!force && t - now.sent < LIVE_MS) return;
    now.sent = t;
    handlers.current.onLive({ index: strokes.current.length, stroke: encodeStroke({ ink: now.kit >> 1, size: now.kit & 1, gapMs: now.gapMs, points: now.points }) });
  };

  function down(event) {
    if (disabled || active.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (inkUsed(strokes.current, limits) >= 1) {
      handlers.current.onFull?.();
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    box.current = canvas.current.getBoundingClientRect();
    const start = event.timeStamp;
    const point = at(event);
    active.current = {
      id: event.pointerId,
      start,
      gapMs: lastEnd.current == null ? 0 : start - lastEnd.current,
      kit: kitNow(),
      points: [[point[0], point[1], 0]],
      tip: null,
      sent: 0,
    };
    schedule();
    live(true);
  }
  function move(event) {
    const now = active.current;
    if (!now || event.pointerId !== now.id) return;
    const native = event.nativeEvent;
    const list = native.getCoalescedEvents?.() ?? [];
    for (const each of list.length ? list : [native]) {
      const [x, y] = at(each);
      const t = Math.max(0, each.timeStamp - now.start);
      const [lx, ly] = now.points.at(-1);
      if (Math.hypot(x - lx, y - ly) >= STEP) {
        now.points.push([x, y, t]);
        now.tip = null;
      } else now.tip = [x, y, t];
    }
    schedule();
    live();
  }
  function up(event) {
    const now = active.current;
    if (!now || event.pointerId !== now.id) return;
    active.current = null;
    // Keep where the finger actually lifted, then drop the points a straight line already covers.
    if (now.tip) {
      const [lx, ly] = now.points.at(-1);
      if (now.tip[0] !== lx || now.tip[1] !== ly) now.points.push(now.tip);
    }
    const stroke = encodeStroke({ ink: now.kit >> 1, size: now.kit & 1, gapMs: now.gapMs, points: simplify(now.points, TOLERANCE) });
    const next = [...strokes.current, stroke];
    if (inkUsed(next, limits) > 1) {
      schedule();
      handlers.current.onLive?.({ index: strokes.current.length, stroke: null });
      handlers.current.onFull?.();
      return;
    }
    strokes.current = next;
    lastEnd.current = event.timeStamp;
    changed();
  }

  // The finger is followed over the whole zone, `above` included (folded monsters' strip): a line
  // started right at the fold still lands on the page, just past its top edge.
  return (
    <div
      className="ink-zone"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onContextMenu={(event) => event.preventDefault()}
    >
      {above}
      <div ref={wrap} className="ink-page ink-pad" data-disabled={disabled || undefined} style={{ aspectRatio: `1000 / ${height}`, "--dots-h": `${5000 / height}%` }}>
        <canvas ref={canvas} className="ink-page__canvas" role="img" aria-label={label} />
        {children}
      </div>
    </div>
  );
}
