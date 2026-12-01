// Shared bits for the live games (one in common, hush; docs/refactor/TOGETHER.md). The server is the
// clock and the referee; these help the screen follow it:
// - the server's clock: every move this phone makes returns `updatedAt` (the server's "now" for that
//   move), which with the round trip gives an estimate of how far this phone's clock is off. Only a
//   clear difference is used; phones and the server normally agree to well under the round trip.
// - quick refreshes while a live moment is on and there's no live connection (local dev, Ably down).
// - "at this moment" timers that re-render the screen.
import { useCallback, useEffect, useRef, useState } from "react";

let best = null; // { offset, rtt }: local − server, from the quickest round trip seen

/** Notes one round trip: sent at `t0`, answered at `t1` (local), the server's time `serverIso`. */
export function noteServerTime(t0, t1, serverIso) {
  const server = Date.parse(serverIso ?? "");
  if (!Number.isFinite(server) || t1 < t0) return;
  const rtt = t1 - t0;
  const offset = (t0 + t1) / 2 - server;
  if (!best || rtt <= best.rtt || Date.now() - best.at > 120_000) best = { offset, rtt, at: Date.now() };
}

/** How far this phone's clock is ahead of the server's (ms), when that's clearly more than noise. */
export function clockOffset() {
  if (!best) return 0;
  return Math.abs(best.offset) > best.rtt / 2 + 40 ? Math.round(best.offset) : 0;
}
/** A server timestamp (ms) on this phone's clock. */
export const toLocal = (serverMs) => (serverMs == null ? null : serverMs + clockOffset());

/** `duo.move` that also learns the server's clock from the answer. */
export function useTimedMove(duo) {
  const { move } = duo;
  return useCallback(
    async (value, options) => {
      const t0 = Date.now();
      const next = await move(value, options);
      if (next?.updatedAt) noteServerTime(t0, Date.now(), next.updatedAt);
      return next;
    },
    [move],
  );
}

/** While `active` and there's no live connection, refresh the match every `ms` (the hook polls 2.5 s). */
export function useQuickPoll(duo, active, ms = 700) {
  const { retry, live } = duo;
  useEffect(() => {
    if (!active || live) return undefined;
    const timer = setInterval(() => document.visibilityState === "visible" && retry(), ms);
    return () => clearInterval(timer);
  }, [active, live, retry, ms]);
}

/** True once the local time reaches `at` (ms); re-renders at that moment. */
export function useReached(at) {
  const [, force] = useState(0);
  const reached = at == null || Date.now() >= at;
  useEffect(() => {
    if (at == null || Date.now() >= at) return undefined;
    const timer = setTimeout(() => force((n) => n + 1), Math.max(0, at - Date.now()) + 5);
    return () => clearTimeout(timer);
  }, [at]);
  return reached;
}

/** The current time, ticking every animation frame (or every `ms`) while `active`. */
export function useNow(active, ms = 0) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    let frame = 0;
    let timer = 0;
    const tick = () => {
      setNow(Date.now());
      if (ms) timer = setTimeout(tick, ms);
      else frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [active, ms]);
  return now;
}

/** A short-lived message or moment: `show(value, ms)` sets it, and it clears itself. */
export function useMoment() {
  const [value, setValue] = useState(null);
  const timer = useRef(0);
  const show = useCallback((next, ms = 1400) => {
    clearTimeout(timer.current);
    setValue(next);
    if (next != null && ms) timer.current = setTimeout(() => setValue(null), ms);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [value, show];
}

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
