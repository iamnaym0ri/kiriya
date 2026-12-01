// Play together (docs/refactor/TOGETHER.md), mounted at /api/me/duo behind a kiriya/admin session.
//   GET  /me/duo                    every game's live match, scores, where the other one is
//   GET  /me/duo/games/:game        one game: its match (as this person sees it), scores, presence
//   GET  /me/duo/games/:game/history  its last finished matches
//   POST /me/duo/games/:game/start  { options? } a new match (or the live one)
//   POST /me/duo/matches/:id/move   { version, move }
//   POST /me/duo/matches/:id/end    stop early (head to head: the other one wins)
//   POST /me/duo/matches/:id/nudge  "I'm waiting for you ♡"
//   POST /me/duo/here               { game | null } heartbeat while a game is open
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../db/client.js";
import { background } from "../lib/background.js";
import { duoGame, duoHistory, duoSummary, endDuo, moveDuo, nudgeDuo, setHere, startDuo } from "../lib/duo.js";

export const duoRoutes = new Hono();

const role = (c) => c.get("session").role;
const GAME = /^[a-z0-9-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODES = { 404: "not_found", 409: "conflict", 429: "slow_down" };

const fail = (c, error, fallback) => {
  if (!error?.status) console.error("duo:", error);
  return c.json(
    { error: CODES[error?.status] ?? "bad_request", message: error?.status ? error.message : fallback, ...(error?.match !== undefined ? { match: error.match } : {}) },
    error?.status ?? 500,
  );
};
const body = (c) => c.req.json().catch(() => null);
const gameParam = (c) => {
  const game = c.req.param("game");
  if (!GAME.test(game ?? "")) throw Object.assign(new Error("That game isn’t here."), { status: 404 });
  return game;
};
const idParam = (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id ?? "")) throw Object.assign(new Error("That game isn’t here any more."), { status: 404 });
  return id;
};

duoRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});

duoRoutes.get("/", async (c) => {
  try {
    return c.json(await duoSummary(await getDb(), role(c)));
  } catch (error) {
    return fail(c, error, "Couldn’t load the games.");
  }
});

duoRoutes.get("/games/:game", async (c) => {
  try {
    return c.json(await duoGame(await getDb(), role(c), gameParam(c)));
  } catch (error) {
    return fail(c, error, "Couldn’t load that game.");
  }
});

duoRoutes.get("/games/:game/history", async (c) => {
  try {
    return c.json({ matches: await duoHistory(await getDb(), role(c), gameParam(c)) });
  } catch (error) {
    return fail(c, error, "Couldn’t load the history.");
  }
});

duoRoutes.post("/games/:game/start", async (c) => {
  try {
    const input = z.object({ options: z.record(z.string(), z.unknown()).optional() }).nullable().catch(null).parse(await body(c)) ?? {};
    const game = await startDuo(await getDb(), role(c), gameParam(c), input, { after: background });
    return c.json(game, game.existing ? 200 : 201);
  } catch (error) {
    return fail(c, error, "That game couldn’t start. Try again?");
  }
});

duoRoutes.post("/matches/:id/move", async (c) => {
  try {
    const input = await body(c);
    if (!input || !Number.isInteger(input.version)) return c.json({ error: "bad_request", message: "That move didn’t make sense." }, 400);
    return c.json(await moveDuo(await getDb(), role(c), idParam(c), input, { after: background }));
  } catch (error) {
    return fail(c, error, "That move didn’t go through. Try again?");
  }
});

duoRoutes.post("/matches/:id/end", async (c) => {
  try {
    return c.json(await endDuo(await getDb(), role(c), idParam(c), { after: background }));
  } catch (error) {
    return fail(c, error, "Couldn’t end that game.");
  }
});

duoRoutes.post("/matches/:id/nudge", async (c) => {
  try {
    return c.json(await nudgeDuo(await getDb(), role(c), idParam(c), { after: background }));
  } catch (error) {
    return fail(c, error, "That nudge didn’t go through.");
  }
});

duoRoutes.post("/here", async (c) => {
  try {
    const input = await body(c);
    const game = input?.game == null ? null : String(input.game);
    if (game !== null && !GAME.test(game)) return c.json({ error: "bad_request", message: "That game isn’t here." }, 400);
    return c.json(await setHere(await getDb(), role(c), game));
  } catch (error) {
    return fail(c, error, "Couldn’t say hi.");
  }
});
