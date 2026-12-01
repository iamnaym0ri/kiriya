import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { INKS, decodeStroke } from "../../../../../../shared/duo/drawing.js";
import { fitCanvas, paintAll, paintStroke, strokeAt, timeline } from "./ink.js";
import "./draw.css";

/**
 * A drawing on its paper, three ways:
 * - `mode="still"`: the finished drawing;
 * - `mode="replay"`: drawn again stroke by stroke at the speed it was made, a little pen dot at the
 *   tip; a tap skips to the end (`onEnd` either way). A new `playKey` plays it again;
 * - `mode="live"`: `strokes` plus the stroke in progress (`live`, a compact stroke), as it streams in.
 * `height` is the page's height in units (the width is always 1000).
 */
export default function Sketch({ strokes, height = 1000, mode = "still", live = null, playKey = 0, onEnd, label = "a drawing", className = "", children }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const scale = useRef(0);
  const [size, setSize] = useState(0);
  const list = useMemo(() => strokes ?? [], [strokes]);

  useLayoutEffect(() => {
    const node = wrap.current;
    if (!node) return undefined;
    const measure = () => setSize(node.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Still and live: paint everything whenever it changes.
  useEffect(() => {
    if (mode === "replay" || !size || !canvas.current) return;
    scale.current = fitCanvas(canvas.current, size, height);
    const ctx = canvas.current.getContext("2d");
    paintAll(ctx, list, scale.current);
    if (mode === "live" && live?.length >= 4) paintStroke(ctx, decodeStroke(live));
  }, [mode, size, height, list, live]);

  return (
    <div ref={wrap} className={`ink-page ${className}`.trim()} style={{ aspectRatio: `1000 / ${height}`, "--dots-h": `${5000 / height}%` }}>
      <canvas ref={canvas} className="ink-page__canvas" role="img" aria-label={label} />
      {mode === "replay" && size > 0 && <Replay canvas={canvas} strokes={list} size={size} height={height} playKey={playKey} onEnd={onEnd} />}
      {children}
    </div>
  );
}

/** The replay's clock and its tap-to-skip layer, painting onto the Sketch's canvas. */
function Replay({ canvas, strokes, size, height, playKey, onEnd }) {
  const plan = useMemo(() => timeline(strokes), [strokes]);
  const bar = useRef(null);
  const state = useRef({ started: 0, cache: null, count: 0, done: false, frame: 0, skip: false });
  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  const [finished, setFinished] = useState(false);

  const paintAt = useCallback(
    (t) => {
      const node = canvas.current;
      if (!node) return;
      const run = state.current;
      const scale = fitCanvas(node, size, height);
      if (!run.cache) run.cache = document.createElement("canvas");
      const cache = run.cache;
      if (cache.width !== node.width || cache.height !== node.height) {
        cache.width = node.width;
        cache.height = node.height;
        run.count = 0;
      }
      const { items } = plan;
      let done = 0;
      while (done < items.length && items[done].end <= t) done += 1;
      const cctx = cache.getContext("2d");
      if (run.count > done) {
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.clearRect(0, 0, cache.width, cache.height);
        run.count = 0;
      }
      if (run.count < done) {
        cctx.setTransform(scale, 0, 0, scale, 0, 0);
        for (let i = run.count; i < done; i += 1) paintStroke(cctx, items[i].stroke);
        run.count = done;
      }
      const ctx = node.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, node.width, node.height);
      ctx.drawImage(cache, 0, 0);
      const item = items[done];
      if (item && item.start <= t) {
        const { count, tail, tip } = strokeAt(item, t);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        paintStroke(ctx, item.stroke, count, tail);
        // The pen: a soft glow in the ink's colour at the tip, so it feels like someone is drawing now.
        const eraser = item.stroke.eraser;
        const r = eraser ? 38 : 20;
        ctx.globalCompositeOperation = "source-over";
        ctx.beginPath();
        ctx.arc(tip[0], tip[1], r, 0, Math.PI * 2);
        ctx.globalAlpha = eraser ? 0.5 : 0.24;
        ctx.fillStyle = eraser ? "#ffffff" : INKS[item.stroke.ink];
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = eraser ? "rgb(84 56 95 / 0.4)" : "rgb(255 255 255 / 0.95)";
        ctx.stroke();
      }
      if (bar.current) bar.current.style.transform = `scaleX(${plan.total ? Math.min(1, t / plan.total) : 1})`;
    },
    [canvas, size, height, plan],
  );

  const finish = useCallback(() => {
    const run = state.current;
    if (run.done) return;
    run.done = true;
    cancelAnimationFrame(run.frame);
    paintAt(Infinity);
    setFinished(true);
    endRef.current?.();
  }, [paintAt]);

  // (Re)start on a new drawing or a new playKey.
  useEffect(() => {
    const run = state.current;
    run.done = false;
    run.count = 0;
    run.started = performance.now();
    setFinished(false);
    if (run.cache) run.cache.getContext("2d").clearRect(0, 0, run.cache.width, run.cache.height);
    const tick = (now) => {
      const t = now - run.started;
      if (t >= plan.total) {
        finish();
        return;
      }
      paintAt(t);
      run.frame = requestAnimationFrame(tick);
    };
    run.frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(run.frame);
  }, [plan, playKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A resize while finished: paint it all again at the new size.
  useEffect(() => {
    if (state.current.done) paintAt(Infinity);
  }, [size, paintAt]);

  useEffect(() => () => {
    const cache = state.current.cache;
    if (cache) cache.width = cache.height = 0;
  }, []);

  if (finished) return null;
  return (
    <button type="button" className="ink-page__skip" onClick={finish} aria-label="skip to the finished drawing">
      <span className="ink-page__bar" aria-hidden="true">
        <span ref={bar} />
      </span>
      <span className="ink-page__hint" aria-hidden="true">
        tap to skip ⏭
      </span>
    </button>
  );
}

/** Paints a drawing (or a few stacked on one page) once into a plain canvas: thumbnails. */
export function paintThumb(node, cssWidth, parts, partHeight) {
  const scale = fitCanvas(node, cssWidth, partHeight * parts.length);
  const ctx = node.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, node.width, node.height);
  // Each part on its own layer, so an eraser in one part never cuts into another.
  const layer = document.createElement("canvas");
  layer.width = node.width;
  layer.height = Math.ceil(partHeight * scale);
  const lctx = layer.getContext("2d");
  parts.forEach((strokes, index) => {
    paintAll(lctx, strokes, scale);
    ctx.drawImage(layer, 0, Math.round(index * partHeight * scale));
  });
  layer.width = layer.height = 0;
}
