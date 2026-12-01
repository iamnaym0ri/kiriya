// Small helpers every two-player game's rules share (docs/refactor/TOGETHER.md). Rules modules run
// on the server (the source of truth) and may also be imported by the game's own screen for shared
// constants or a local preview of a move. Nothing here touches the network or the database.

export const ROLES = ["kiriya", "admin"];
export const other = (role) => (role === "kiriya" ? "admin" : "kiriya");
export const isRole = (value) => value === "kiriya" || value === "admin";

/** A move the rules turn away; the player sees `message` (keep it short and kind). */
export class DuoMoveError extends Error {
  constructor(message = "that move isn’t allowed ♡", status = 400) {
    super(message);
    this.status = status;
  }
}
export const illegal = (message, status) => {
  throw new DuoMoveError(message, status);
};

/** A whole number in [0, n) from the engine's `rng` (a function giving [0, 1)). */
export const randomInt = (rng, n) => Math.floor(rng() * n);
/** A copy of `list`, shuffled with `rng`. */
export function shuffled(list, rng) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(rng, i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
/** `count` different items from `list`. */
export const pick = (list, count, rng) => shuffled(list, rng).slice(0, count);

/** The usual view: everything except `state.secret` (and each player's own corner of `state.private`). */
export function plainView(state, role) {
  const { secret, private: mine, ...rest } = state;
  return mine ? { ...rest, mine: mine[role] ?? null } : rest;
}

/**
 * Live games (`presence: true` in the rules) get `presence` in move/end: when each one last said
 * "I'm here" in this game (ms, or null). Here = a heartbeat within `ms` (the phones beat every 12 s).
 */
export const isHere = (presence, role, now, ms = 20_000) => Boolean(presence && presence[role] != null && now - presence[role] < ms);
/**
 * Whether `role` has really gone from this game: not seen in it (even before stepping away to
 * another app) for `ms`. A glance at another app isn't gone; a dead phone is, after a while.
 */
export const isGone = (presence, role, now, ms = 30_000) => {
  const seen = presence?.seen?.[role] ?? presence?.[role] ?? null;
  return seen == null || now - seen > ms;
};
