// Everything a two-player game's screen needs (docs/refactor/TOGETHER.md): the match as this person
// sees it, whose turn it is, whether the other one is here right now, and the moves. The server is the
// referee: `move()` sends a move and the board that comes back is the truth. Live updates come over
// Ably; without it (local dev, a dropped connection) the open game polls every 2.5 s.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../lib/api.js";
import { haptic } from "../../../lib/native.js";
import { joinDuoLive, sendDuoLive } from "./live.js";

export const duoSummaryKey = ["me", "duo"];
export const duoKey = (game) => ["me", "duo", game];
const POLL_MS = 2500;
const BEAT_MS = 12_000;
const other = (role) => (role === "kiriya" ? "admin" : "kiriya");

/** The play-together list: every game's live match and scores (kept fresh by live events while shown). */
export function useDuoSummary({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: duoSummaryKey, queryFn: () => api("/me/duo"), enabled, staleTime: 15_000, refetchOnWindowFocus: true });
  const live = Boolean(query.data?.live);
  useEffect(() => {
    if (!enabled || !live) return undefined;
    return joinDuoLive({
      onEvent: (name) => {
        if (name === "duo" || name === "here") queryClient.invalidateQueries({ queryKey: duoSummaryKey, exact: true });
      },
    });
  }, [enabled, live, queryClient]);
  return query;
}

/** How many games are waiting on this person's move (the play tab's count). Light: every 2 min and on focus. */
export function useDuoTurns({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: duoSummaryKey, queryFn: () => api("/me/duo"), enabled, staleTime: 30_000, refetchInterval: 120_000, refetchOnWindowFocus: true });
  // A game's notification arriving while the app is open (src/lib/native.js): refresh at once.
  useEffect(() => {
    if (!enabled) return undefined;
    const onPush = (event) => {
      if (event.detail?.kind !== "duo") return;
      queryClient.invalidateQueries({ queryKey: duoSummaryKey });
    };
    window.addEventListener("app:push", onPush);
    return () => window.removeEventListener("app:push", onPush);
  }, [enabled, queryClient]);
  const games = query.data?.games ?? {};
  return Object.values(games).filter((game) => game.live?.yourTurn).length;
}

/**
 * One game, open on screen. Returns:
 * - `match` (null before the first one), `view` (the rules' view for this person), `me`, `them`,
 *   `names` ({ kiriya, admin }), `myTurn`, `theirTurn`, `done`, `result`, `stats`, `here` (the
 *   other one has this game open right now);
 * - `move(m, { quiet })` → the new match, or null if it was turned away (then `error` says why,
 *   briefly, unless `quiet`: a race game's "too slow" needn't be an error);
 * - `start(options)`, `end()`, `nudge()`;
 * - `signal(kind, data)` / `onSignal(kind, fn)`: quick unsaved signals between the phones while both
 *   are here (only with the live connection; never rely on them for the game's state).
 */
export function useDuo(game, { enabled = true } = {}) {
  const queryClient = useQueryClient();
  const key = useMemo(() => duoKey(game), [game]);
  const query = useQuery({ queryKey: key, queryFn: () => api(`/me/duo/games/${game}`), enabled: enabled && Boolean(game), staleTime: 0, refetchOnWindowFocus: true });
  const data = query.data;
  const me = data?.me ?? null;
  const [connected, setConnected] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const signals = useRef(new Map());
  const errorTimer = useRef(0);

  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: key, exact: true }), [queryClient, key]);
  const setMatch = useCallback(
    (match) => {
      queryClient.setQueryData(key, (old) => (old ? { ...old, match } : old));
      queryClient.invalidateQueries({ queryKey: duoSummaryKey, exact: true });
    },
    [queryClient, key],
  );
  const showError = useCallback((message) => {
    clearTimeout(errorTimer.current);
    setError(message || null);
    if (message) errorTimer.current = setTimeout(() => setError(null), 3200);
  }, []);
  useEffect(() => () => clearTimeout(errorTimer.current), []);

  // Live: the server's "changed" events, the other one arriving or leaving, and their signals.
  useEffect(() => {
    if (!enabled || !game || !data?.live) return undefined;
    return joinDuoLive({
      onEvent: (name, payload) => {
        if (name === "duo" && payload?.game === game) {
          const current = queryClient.getQueryData(key)?.match;
          if (!current || current.id !== payload.id || payload.version > current.version) refresh();
        } else if (name === "here" && payload?.role && payload.role !== me) {
          queryClient.setQueryData(key, (old) => (old ? { ...old, them: { game: payload.game, here: payload.game === game } } : old));
        } else if (name === "live" && payload?.game === game && payload.from !== me) {
          signals.current.get(payload.kind)?.forEach((listener) => listener(payload.data));
        }
      },
      onStatus: setConnected,
    });
  }, [enabled, game, data?.live, me, key, queryClient, refresh]);

  // "I'm here": a heartbeat while the game is open and on screen (it also catches a missed event).
  useEffect(() => {
    if (!enabled || !game) return undefined;
    let stopped = false;
    const beat = async () => {
      if (document.visibilityState !== "visible") return;
      const answer = await api("/me/duo/here", { method: "POST", body: { game } }).catch(() => null);
      const current = queryClient.getQueryData(key);
      if (!answer || stopped || !current) return;
      const liveId = current.match?.status === "active" ? current.match.id : null;
      if ((answer.live?.id ?? null) !== liveId || (answer.live && answer.live.version !== current.match?.version)) refresh();
      else if (current.them?.here !== answer.them?.here) queryClient.setQueryData(key, (old) => (old ? { ...old, them: answer.them } : old));
    };
    const leave = () => api("/me/duo/here", { method: "POST", body: { game: null } }).catch(() => {});
    beat();
    const timer = setInterval(beat, BEAT_MS);
    const onVisibility = () => (document.visibilityState === "visible" ? beat() : leave());
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      leave();
    };
  }, [enabled, game, key, queryClient, refresh]);

  // No live connection: poll while it's on screen.
  useEffect(() => {
    if (!enabled || !game || connected || !query.isSuccess) return undefined;
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, game, connected, query.isSuccess, refresh]);

  const match = data?.match ?? null;
  const matchRef = useRef(match);
  matchRef.current = match;

  const move = useCallback(
    async (value, { quiet = false } = {}) => {
      const current = matchRef.current;
      if (!current || current.status !== "active") return null;
      setPending(true);
      try {
        const next = await api(`/me/duo/matches/${current.id}/move`, { method: "POST", body: { version: current.version, move: value } });
        matchRef.current = next;
        setMatch(next);
        showError(null);
        // A finished match changes the scores too.
        if (next.status === "done") refresh();
        return next;
      } catch (failure) {
        if (failure?.body?.match) {
          matchRef.current = failure.body.match;
          setMatch(failure.body.match);
        }
        if (!quiet) {
          showError(failure?.message || "that didn’t go through, try again?");
          haptic("warning");
        }
        return null;
      } finally {
        setPending(false);
      }
    },
    [setMatch, showError, refresh],
  );

  const start = useCallback(
    async (options) => {
      setPending(true);
      try {
        const next = await api(`/me/duo/games/${game}/start`, { method: "POST", body: options ? { options } : {} });
        queryClient.setQueryData(key, next);
        queryClient.invalidateQueries({ queryKey: duoSummaryKey, exact: true });
        haptic("light");
        return next.match;
      } catch (failure) {
        showError(failure?.message || "couldn’t start, try again?");
        return null;
      } finally {
        setPending(false);
      }
    },
    [game, key, queryClient, showError],
  );

  const end = useCallback(async () => {
    const current = matchRef.current;
    if (!current || current.status !== "active") return null;
    try {
      const next = await api(`/me/duo/matches/${current.id}/end`, { method: "POST", body: {} });
      if (next?.result?.ended === "abandoned") {
        queryClient.setQueryData(key, (old) => (old ? { ...old, match: null } : old));
        queryClient.invalidateQueries({ queryKey: duoSummaryKey, exact: true });
      } else {
        setMatch(next);
        refresh();
      }
      return next;
    } catch (failure) {
      showError(failure?.message);
      return null;
    }
  }, [key, queryClient, setMatch, showError, refresh]);

  const nudge = useCallback(async () => {
    const current = matchRef.current;
    if (!current) return false;
    try {
      await api(`/me/duo/matches/${current.id}/nudge`, { method: "POST", body: {} });
      queryClient.setQueryData(key, (old) => (old?.match ? { ...old, match: { ...old.match, nudgedAt: new Date().toISOString() } } : old));
      haptic("light");
      return true;
    } catch (failure) {
      showError(failure?.message);
      return false;
    }
  }, [key, queryClient, showError]);

  const signal = useCallback((kind, value) => sendDuoLive("live", { game, from: me, kind, data: value }), [game, me]);
  const onSignal = useCallback((kind, listener) => {
    const set = signals.current.get(kind) ?? new Set();
    set.add(listener);
    signals.current.set(kind, set);
    return () => set.delete(listener);
  }, []);

  const them = me ? other(me) : null;
  return {
    game,
    loading: query.isPending,
    failed: query.isError,
    retry: refresh,
    me,
    them,
    names: data?.names ?? { kiriya: "Kiriya", admin: "Josh" },
    kind: data?.kind ?? null,
    match,
    view: match?.view ?? null,
    status: match?.status ?? null,
    active: match?.status === "active",
    done: match?.status === "done",
    result: match?.result ?? null,
    myTurn: Boolean(match?.yourTurn),
    theirTurn: Boolean(match && match.status === "active" && !match.yourTurn && (match.turn === them || match.turn === "both")),
    stats: data?.stats ?? null,
    here: Boolean(data?.them?.here),
    live: connected,
    pending,
    error,
    showError,
    move,
    start,
    end,
    nudge,
    signal,
    onSignal,
  };
}

/** Listens to one kind of quick signal from the other phone while mounted. */
export function useDuoSignal(duo, kind, listener) {
  const latest = useRef(listener);
  latest.current = listener;
  const { onSignal } = duo;
  useEffect(() => onSignal(kind, (value) => latest.current(value)), [onSignal, kind]);
}
