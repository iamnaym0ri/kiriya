// Play together (Josh, 2026-11-30; docs/refactor/TOGETHER.md): two-player games for Kiriya and
// Josh, the server as referee. Each game's rules live in shared/duo/<game>.js and decide what a move
// does; this file keeps the matches (one live match per game), turns moves made against an old board
// away, tells the other phone something changed (Ably, channel DUO_CHANNEL), and sends a "your turn"
// notification when the other one isn't looking at that game right now. Scores and streaks are
// worked out from the finished matches each time, so they can't drift.
import { randomInt } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { schema } from "../db/client.js";
import { DUO_RULES, duoRules } from "../../shared/duo/index.js";
import { DuoMoveError, ROLES, other, plainView } from "../../shared/duo/kit.js";
import { sendToSubscribers } from "../push/webpush.js";
import { names } from "./chat.js";
import { DUO_CHANNEL, ablyConfigured, publish } from "./realtime.js";

/** A heartbeat this recent means they have that game open right now. */
export const HERE_MS = 30_000;
/** At most one "your turn" notification per person per match in this long (quick live games). */
export const NOTIFY_GAP_MS = 90_000;
/** A nudge ("I'm waiting for you ♡") at most this often. */
export const NUDGE_GAP_MS = 10 * 60_000;
const HERE_KEY = { kiriya: "duo:here:kiriya", admin: "duo:here:admin" };
const LAST_DONE_SHOWN_MS = 7 * 24 * 3600_000;

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
function mustRules(game) {
  const rules = duoRules(game);
  if (!rules) throw fail("That game isn’t here.", 404);
  return rules;
}

/** The engine's dice: [0, 1) from the system's secure random source. */
export const secureRng = () => randomInt(0, 2 ** 47) / 2 ** 47;

/** The rules' `turn(state)` (a role, "both", null, or a list of roles still to move) as the stored column. */
export function turnColumn(value) {
  const list = Array.isArray(value) ? value.filter((r) => ROLES.includes(r)) : value === "both" ? ROLES : ROLES.includes(value) ? [value] : [];
  const unique = [...new Set(list)];
  return unique.length === 2 ? "both" : (unique[0] ?? null);
}
export const waitingOn = (turn) => (turn === "both" ? [...ROLES] : ROLES.includes(turn) ? [turn] : []);

function shape(row, role, rules) {
  if (!row) return null;
  const done = row.status !== "active";
  const view = (rules.view ?? plainView)(row.state, role, { done });
  return {
    id: row.id,
    game: row.game,
    status: row.status,
    version: row.version,
    turn: row.turn,
    yourTurn: waitingOn(row.turn).includes(role),
    startedBy: row.startedBy,
    first: row.first,
    view,
    result: row.result ?? null,
    nudgedAt: row.nudgedAt?.toISOString?.() ?? null,
    createdAt: row.createdAt?.toISOString?.() ?? row.createdAt,
    updatedAt: row.updatedAt?.toISOString?.() ?? row.updatedAt,
    finishedAt: row.finishedAt?.toISOString?.() ?? null,
  };
}

// ---------- who's here ----------

async function readHere(db) {
  const rows = await db.select().from(schema.kv).where(inArray(schema.kv.key, Object.values(HERE_KEY)));
  const out = { kiriya: null, admin: null };
  for (const row of rows) for (const role of ROLES) if (row.key === HERE_KEY[role]) out[role] = row.value;
  return out;
}
const hereIn = (entry, game, now) => Boolean(entry?.game && entry.game === game && now - Date.parse(entry.at) < HERE_MS);
/** Where the other one is in play together right now: { game, here } (game null when away). */
function theirPresence(all, role, game, now) {
  const entry = all[other(role)];
  const fresh = Boolean(entry?.game) && now - Date.parse(entry.at) < HERE_MS;
  return { game: fresh ? entry.game : null, here: hereIn(entry, game, now) };
}

/**
 * A heartbeat from the phone while a game is open (every ~12 s), or `game: null` when it closes.
 * Answers with the other one's presence and the game's live version, so the phone can catch up if
 * a live event went missing.
 */
export async function setHere(db, role, game, { now = new Date() } = {}) {
  if (game != null) mustRules(game);
  const before = (await readHere(db))[role];
  const value = { game: game ?? null, at: now.toISOString() };
  await db
    .insert(schema.kv)
    .values({ key: HERE_KEY[role], value, updatedAt: now })
    .onConflictDoUpdate({ target: schema.kv.key, set: { value, updatedAt: now } });
  const arrived = (before?.game ?? null) !== (game ?? null) || now - Date.parse(before?.at ?? 0) > HERE_MS;
  if (arrived) await publish("here", { role, game: game ?? null }, DUO_CHANNEL);
  const all = await readHere(db);
  let live = null;
  if (game) {
    const [row] = await db.select({ id: schema.duoMatches.id, version: schema.duoMatches.version }).from(schema.duoMatches).where(and(eq(schema.duoMatches.game, game), eq(schema.duoMatches.status, "active")));
    live = row ?? null;
  }
  return { them: theirPresence(all, role, game, now.getTime()), live };
}

// ---------- scores ----------

/** Wins, draws and co-op bests for each game, from its finished matches. */
export function tally(results, kind, { lowBest = false } = {}) {
  const stats = { played: 0, kiriya: 0, admin: 0, draws: 0, won: 0, best: null, streak: 0, streakBy: null };
  for (const result of results) {
    if (!result || result.ended === "abandoned") continue;
    stats.played += 1;
    if (result.winner === "kiriya" || result.winner === "admin") stats[result.winner] += 1;
    if (result.winner === "draw") stats.draws += 1;
    // A co-op "best" is the highest score, or the lowest for games where fewer is better (`best: "low"`).
    if (typeof result.score === "number" && (!lowBest || result.won !== false)) stats.best = stats.best == null ? result.score : lowBest ? Math.min(stats.best, result.score) : Math.max(stats.best, result.score);
    if (kind === "versus") {
      // The current run of wins in a row, and whose it is.
      if (result.winner === "kiriya" || result.winner === "admin") {
        stats.streak = stats.streakBy === result.winner ? stats.streak + 1 : 1;
        stats.streakBy = result.winner;
      } else if (result.winner === "draw") {
        stats.streak = 0;
        stats.streakBy = null;
      }
    } else {
      if (result.won) stats.won += 1;
      stats.streak = result.won ? stats.streak + 1 : result.won === false ? 0 : stats.streak;
    }
  }
  return stats;
}

async function statsFor(db, games) {
  const rows = await db
    .select({ game: schema.duoMatches.game, result: schema.duoMatches.result })
    .from(schema.duoMatches)
    .where(and(inArray(schema.duoMatches.game, games), eq(schema.duoMatches.status, "done")))
    .orderBy(asc(schema.duoMatches.finishedAt));
  const by = Object.fromEntries(games.map((game) => [game, []]));
  for (const row of rows) by[row.game]?.push(row.result);
  return Object.fromEntries(games.map((game) => [game, tally(by[game], DUO_RULES[game]?.kind, { lowBest: DUO_RULES[game]?.best === "low" })]));
}

// ---------- reading ----------

/** The play-together section: every game's live match (if any), scores, and where the other one is. */
export async function duoSummary(db, role, { now = new Date() } = {}) {
  const ids = Object.keys(DUO_RULES).filter((id) => !DUO_RULES[id].stub);
  const live = await db.select().from(schema.duoMatches).where(eq(schema.duoMatches.status, "active"));
  const stats = await statsFor(db, ids);
  const games = Object.fromEntries(
    ids.map((id) => {
      const row = live.find((m) => m.game === id);
      return [
        id,
        {
          live: row ? { id: row.id, version: row.version, turn: row.turn, yourTurn: waitingOn(row.turn).includes(role), startedBy: row.startedBy, updatedAt: row.updatedAt.toISOString() } : null,
          stats: stats[id],
        },
      ];
    }),
  );
  return { me: role, games, them: theirPresence(await readHere(db), role, null, now.getTime()), names: await names(db), live: ablyConfigured() };
}

/** One game: its live match (or the last one, for a week, so the result and "again?" stay), scores and presence. */
export async function duoGame(db, role, game, { now = new Date() } = {}) {
  const rules = mustRules(game);
  const [live] = await db.select().from(schema.duoMatches).where(and(eq(schema.duoMatches.game, game), eq(schema.duoMatches.status, "active")));
  let row = live ?? null;
  if (!row) {
    const [last] = await db.select().from(schema.duoMatches).where(and(eq(schema.duoMatches.game, game), eq(schema.duoMatches.status, "done"))).orderBy(desc(schema.duoMatches.finishedAt)).limit(1);
    if (last && now - last.finishedAt < LAST_DONE_SHOWN_MS && last.result?.ended !== "abandoned") row = last;
  }
  return {
    game,
    kind: rules.kind,
    me: role,
    match: shape(row, role, rules),
    stats: (await statsFor(db, [game]))[game],
    them: theirPresence(await readHere(db), role, game, now.getTime()),
    names: await names(db),
    live: ablyConfigured(),
  };
}

/** The last finished matches of a game (newest first), each as this person sees it at the end. */
export async function duoHistory(db, role, game, { limit = 20 } = {}) {
  const rules = mustRules(game);
  const rows = await db.select().from(schema.duoMatches).where(and(eq(schema.duoMatches.game, game), eq(schema.duoMatches.status, "done"))).orderBy(desc(schema.duoMatches.finishedAt)).limit(Math.min(50, limit));
  return rows.filter((row) => row.result?.ended !== "abandoned").map((row) => shape(row, role, rules));
}

// ---------- notifications ----------

function link(game, id) {
  return `/world/play?duo=${encodeURIComponent(game)}${id ? `&match=${id}` : ""}`;
}

/**
 * Tells `to` about a match, unless they're looking at that game right now, or (for ordinary turns)
 * they heard about it moments ago. `force` skips the gap (a finished game, a nudge).
 */
async function tell(db, { to, row, title, body, force = false, send, after, now }) {
  const here = await readHere(db);
  if (hereIn(here[to], row.game, now.getTime())) return false;
  const last = Date.parse(row.notified?.[to] ?? 0);
  if (!force && now - last < NOTIFY_GAP_MS) return false;
  const notified = { ...(row.notified ?? {}), [to]: now.toISOString() };
  await db.update(schema.duoMatches).set({ notified }).where(eq(schema.duoMatches.id, row.id));
  await after(() => send(db, { title, body, navigate: link(row.game, row.id), kind: "duo", threadId: `duo-${row.game}` }, { role: to, ttlSeconds: 24 * 3600 }).catch(() => null));
  return true;
}

function endingLine(result, to, byName, toName) {
  if (result.coop || result.won != null) {
    if (result.ended === "stopped") return `${byName} ended the round`;
    const score = typeof result.score === "number" ? ` · ${result.score}` : "";
    return result.won ? `you did it together ♡${score}` : `so close, try again together?${score}`;
  }
  if (result.ended === "resigned") return result.winner === to ? `${byName} gave you this one ♡` : `${toName} won`;
  if (result.winner === "draw") return "it’s a draw! rematch? ♡";
  return result.winner === to ? "you won ✨ rematch?" : `${byName} won this one ♡ rematch?`;
}

// ---------- changing ----------

/** Starts a new match of `game` (or answers with the live one, if there is one). */
export async function startDuo(db, role, game, input = {}, { now = new Date(), rng = secureRng, send = sendToSubscribers, after = (task) => task() } = {}) {
  const rules = mustRules(game);
  const [live] = await db.select({ id: schema.duoMatches.id }).from(schema.duoMatches).where(and(eq(schema.duoMatches.game, game), eq(schema.duoMatches.status, "active")));
  if (live) return { ...(await duoGame(db, role, game, { now })), existing: true };
  const [previous] = await db.select({ first: schema.duoMatches.first }).from(schema.duoMatches).where(eq(schema.duoMatches.game, game)).orderBy(desc(schema.duoMatches.createdAt)).limit(1);
  // Turns alternate: whoever didn't go first last time goes first now (the starter, the first time).
  const first = previous ? other(previous.first) : role;
  let state;
  try {
    state = rules.setup({ first, starter: role, rng, now: now.getTime(), options: input?.options ?? {} });
  } catch (error) {
    if (error instanceof DuoMoveError) throw fail(error.message, error.status ?? 400);
    throw error;
  }
  const turn = turnColumn(rules.turn(state));
  const [row] = await db
    .insert(schema.duoMatches)
    .values({ game, status: "active", startedBy: role, first, state, turn, version: 0, createdAt: now, updatedAt: now })
    .onConflictDoNothing()
    .returning();
  // The other phone started one in the same moment: theirs it is.
  if (!row) return { ...(await duoGame(db, role, game, { now })), existing: true };
  await publish("duo", { game, id: row.id, version: row.version, turn: row.turn, status: row.status, by: role, what: "start" }, DUO_CHANNEL);
  const who = await names(db);
  const to = other(role);
  const yourMove = waitingOn(turn).includes(to);
  const custom = rules.notify?.({ state, by: role, to, names: who, what: "start" });
  if (custom !== null) {
    await tell(db, {
      to,
      row,
      title: custom?.title ?? `${who[role]} wants to play ${rules.title} ♡`,
      body: custom?.body ?? (yourMove ? "your move, come play" : `${who[role]} goes first, come watch`),
      force: true,
      send,
      after,
      now,
    });
  }
  return duoGame(db, role, game, { now });
}

/**
 * A move. `version` is the version of the board the player was looking at; if anything changed
 * since, the move is turned away (409) with the latest board, so nothing is ever overwritten.
 */
export async function moveDuo(db, role, id, input = {}, { now = new Date(), rng = secureRng, send = sendToSubscribers, after = (task) => task() } = {}) {
  let [row] = await db.select().from(schema.duoMatches).where(eq(schema.duoMatches.id, id));
  if (!row) throw fail("That game isn’t here any more.", 404);
  const rules = mustRules(row.game);
  const latest = async () => (await duoGame(db, role, row.game, { now })).match;
  // Games whose two players act on their own corners at the same time (`concurrent: true`, e.g.
  // each playing their own round) take a move against any board; the rules check it still fits.
  for (let attempt = 0; ; attempt += 1) {
    if (row.status !== "active") throw fail("That game has finished ♡", 409, { match: await latest() });
    if (input?.version !== row.version && !rules.concurrent) throw fail("The board changed, have a look ♡", 409, { match: await latest() });
    let outcome;
    try {
      outcome = rules.move(row.state, { role, move: input?.move ?? null, rng, now: now.getTime() });
    } catch (error) {
      if (error instanceof DuoMoveError) throw fail(error.message, error.status ?? 400, { match: shape(row, role, rules) });
      throw error;
    }
    const state = outcome.state;
    const done = outcome.done ?? null;
    const turn = done ? null : turnColumn(rules.turn(state));
    const result = done ? { ...done, coop: rules.kind !== "versus" } : null;
    const [saved] = await db
      .update(schema.duoMatches)
      .set({ state, turn, version: row.version + 1, updatedAt: now, ...(done ? { status: "done", result, finishedAt: now } : {}) })
      .where(and(eq(schema.duoMatches.id, id), eq(schema.duoMatches.version, row.version), eq(schema.duoMatches.status, "active")))
      .returning();
    if (!saved) {
      if (!rules.concurrent || attempt >= 4) throw fail("The board changed, have a look ♡", 409, { match: await latest() });
      [row] = await db.select().from(schema.duoMatches).where(eq(schema.duoMatches.id, id));
      continue;
    }
    await publish("duo", { game: row.game, id, version: saved.version, turn: saved.turn, status: saved.status, by: role, what: done ? "done" : "move" }, DUO_CHANNEL);

    const to = other(role);
    const who = await names(db);
    const custom = rules.notify?.({ state, by: role, to, names: who, what: done ? "done" : "move", done: result });
    if (custom !== null) {
      if (done) {
        await tell(db, { to, row: saved, title: custom?.title ?? rules.title, body: custom?.body ?? endingLine(result, to, who[role], who[to]), force: true, send, after, now });
      } else if (waitingOn(turn).includes(to) && !waitingOn(row.turn).includes(to)) {
        await tell(db, { to, row: saved, title: custom?.title ?? `${rules.title} ♡`, body: custom?.body ?? `${who[role]} played, your turn`, send, after, now });
      }
    }
    return shape(saved, role, rules);
  }
}

/**
 * Ends a live match early: in a head-to-head game the one who stops gives the other the win; in a
 * team or just-for-fun game it simply stops (the rules' `end` may still score it). A match nobody
 * moved in disappears without counting.
 */
export async function endDuo(db, role, id, { now = new Date(), send = sendToSubscribers, after = (task) => task() } = {}) {
  const [row] = await db.select().from(schema.duoMatches).where(eq(schema.duoMatches.id, id));
  if (!row) throw fail("That game isn’t here any more.", 404);
  const rules = mustRules(row.game);
  if (row.status !== "active") return shape(row, role, rules);
  const untouched = row.version === 0;
  const scored = rules.end?.(row.state, { role }) ?? {};
  const result = untouched
    ? { winner: null, ended: "abandoned", coop: rules.kind !== "versus" }
    : rules.kind === "versus"
      ? { winner: other(role), ended: "resigned", coop: false, ...scored }
      : { winner: null, ended: "stopped", coop: true, won: false, ...scored };
  const [saved] = await db
    .update(schema.duoMatches)
    .set({ status: "done", turn: null, result, finishedAt: now, updatedAt: now, version: row.version + 1 })
    .where(and(eq(schema.duoMatches.id, id), eq(schema.duoMatches.status, "active")))
    .returning();
  if (!saved) return (await duoGame(db, role, row.game, { now })).match;
  await publish("duo", { game: row.game, id, version: saved.version, turn: null, status: "done", by: role, what: "end" }, DUO_CHANNEL);
  // (A match the rules call abandoned, e.g. nobody really played yet, ends without a notification.)
  if (!untouched && result.ended !== "abandoned") {
    const who = await names(db);
    const to = other(role);
    await tell(db, { to, row: saved, title: rules.title, body: endingLine(result, to, who[role], who[to]), force: true, send, after, now });
  }
  return shape(saved, role, rules);
}

/** "I'm waiting for you ♡": a gentle push to the one whose move it is, at most every ten minutes. */
export async function nudgeDuo(db, role, id, { now = new Date(), send = sendToSubscribers, after = (task) => task() } = {}) {
  const [row] = await db.select().from(schema.duoMatches).where(eq(schema.duoMatches.id, id));
  if (!row || row.status !== "active") throw fail("That game has finished ♡", 409);
  const rules = mustRules(row.game);
  const to = other(role);
  if (!waitingOn(row.turn).includes(to)) throw fail("It’s your move ♡", 409);
  if (row.nudgedAt && now - row.nudgedAt < NUDGE_GAP_MS) throw fail("You nudged a moment ago ♡", 429);
  const who = await names(db);
  const [saved] = await db.update(schema.duoMatches).set({ nudgedAt: now }).where(eq(schema.duoMatches.id, id)).returning();
  const sent = await tell(db, { to, row: saved, title: `${who[role]} is waiting for you ♡`, body: `your move in ${rules.title}`, force: true, send, after, now });
  return { nudged: true, sent, nudgedAt: now.toISOString() };
}
