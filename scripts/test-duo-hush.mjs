// hush (shared/duo/hush.js; docs/refactor/TOGETHER.md): hands stay secret, the hold-ready ritual,
// lowest-first plays, a heart lost (and the lower cards shown and set aside), the bonus hearts,
// losing at no hearts, winning at level 8, full games, and a run through the real API with plays
// landing at the same moment.
//   node --test scripts/test-duo-hush.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import rules, { BONUS_AFTER, HEARTS, LEVELS, MISS_LOCK_MS, deal } from "../shared/duo/hush.js";
import { seeded } from "../shared/duo/one-in-common.js";
import { DuoMoveError } from "../shared/duo/kit.js";

const names = { kiriya: "Kiriya", admin: "Josh" };
const start = (seed = 3) => rules.setup({ first: "kiriya", starter: "kiriya", rng: seeded(seed), now: 0, options: {} });
let dice = seeded(77);
// A clock that moves on 5 s per move (well past the breath after a card too early).
let clock = 0;
const play = (state, role, move, now = (clock += 5000), presence) => rules.move(state, { role, move, rng: dice, now, presence });
const refused = (fn, pattern) =>
  assert.throws(fn, (error) => {
    assert.ok(error instanceof DuoMoveError, `expected a refusal, got ${error}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
const readyBoth = (state) => play(play(state, "kiriya", { type: "ready", level: state.level }).state, "admin", { type: "ready", level: state.level }).state;
/** A level with hands chosen by the test. */
const withHands = (state, kiriya, admin) => ({ ...state, private: { kiriya, admin } });
/** Plays the whole level perfectly (always whoever holds the lowest card). */
function clearLevel(state) {
  let outcome = { state };
  while (outcome.state.phase === "play" && outcome.state.level === state.level) {
    const s = outcome.state;
    const role = !s.private.admin.length || (s.private.kiriya.length && s.private.kiriya[0] < s.private.admin[0]) ? "kiriya" : "admin";
    outcome = play(s, role, { type: "play", level: s.level, card: s.private[role][0] });
    if (outcome.done) break;
  }
  return outcome;
}

test("Dealing: level n gives each of you n different numbers from 1–100, sorted", () => {
  for (let level = 1; level <= LEVELS; level += 1) {
    const hands = deal(level, seeded(level));
    assert.equal(hands.kiriya.length, level);
    assert.equal(hands.admin.length, level);
    const all = [...hands.kiriya, ...hands.admin];
    assert.equal(new Set(all).size, level * 2);
    assert.ok(all.every((n) => Number.isInteger(n) && n >= 1 && n <= 100));
    assert.deepEqual(hands.kiriya, [...hands.kiriya].sort((a, b) => a - b));
  }
  const state = start();
  assert.deepEqual([state.level, state.hearts, state.cleared, state.phase], [1, HEARTS, 0, "ready"]);
  assert.deepEqual(rules.turn(state), ["kiriya", "admin"]);
});

test("Hands are secret: each view has your own numbers and only a count of theirs, until the end", () => {
  const state = withHands(readyBoth(start(9)), [12, 40, 77], [5, 63, 90]);
  for (const role of ["kiriya", "admin"]) {
    const view = rules.view(state, role, { done: false });
    assert.equal(view.private, undefined);
    assert.equal(view.hands, undefined);
    assert.deepEqual(view.mine, state.private[role]);
    assert.equal(view.theirs, 3);
    const theirs = state.private[role === "kiriya" ? "admin" : "kiriya"];
    const text = JSON.stringify({ ...view, mine: null });
    for (const n of theirs) assert.ok(!new RegExp(`\\b${n}\\b`).test(text), `${role} can see ${n}`);
  }
  const end = rules.view(state, "admin", { done: true });
  assert.deepEqual(end.hands, { kiriya: [12, 40, 77], admin: [5, 63, 90] });
});

test("The hush: both hold ready; refusals for stale levels, double readies and plays before it starts", () => {
  const state = start();
  refused(() => play(state, "kiriya", { type: "play", level: 1, card: state.private.kiriya[0] }), /ready together/);
  refused(() => play(state, "kiriya", { type: "ready", level: 2 }), /gone by/);
  refused(() => play(state, "kiriya", { type: "ready" }), /gone by/);
  refused(() => play(state, "kiriya", { type: "hop", level: 1 }), /didn’t make sense/);
  refused(() => play(state, "kiriya", null), /gone by/);
  const one = play(state, "kiriya", { type: "ready", level: 1 }).state;
  assert.equal(one.phase, "ready");
  assert.deepEqual(rules.turn(one), ["admin"]);
  refused(() => play(one, "kiriya", { type: "ready", level: 1 }), /ready/);
  const both = play(one, "admin", { type: "ready", level: 1 }).state;
  assert.equal(both.phase, "play");
  assert.equal(both.last.type, "begin");
  assert.ok(both.event > one.event);
  refused(() => play(both, "admin", { type: "ready", level: 1 }), /already playing/);
});

test("Lowest first: a tap plays your own lowest card (and only that one); in order costs nothing", () => {
  let state = withHands(readyBoth(start()), [10, 30], [20, 40]);
  state = { ...state, level: 2 };
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 30 }), /already down/);
  refused(() => play(state, "kiriya", { type: "play", level: 2 }), /already down/);
  refused(() => play(state, "kiriya", { type: "play", level: 1, card: 10 }), /gone by/);
  state = play(state, "kiriya", { type: "play", level: 2, card: 10 }).state;
  assert.deepEqual(state.private.kiriya, [30]);
  assert.deepEqual(state.pile, [{ card: 10, by: "kiriya" }]);
  assert.equal(state.hearts, HEARTS);
  assert.equal(state.last.type, "play");
  // A double tap (the same card again) is turned away.
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 10 }), /already down/);
  state = play(state, "admin", { type: "play", level: 2, card: 20 }).state;
  state = play(state, "kiriya", { type: "play", level: 2, card: 30 }).state;
  assert.deepEqual(rules.turn(state), ["admin"]);
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 30 }), /empty/);
});

test("Too early: a heart drifts away, and every lower card the other was holding is shown and set aside", () => {
  let state = { ...withHands(readyBoth(start()), [50, 60, 95], [12, 33, 70]), level: 3 };
  state = play(state, "kiriya", { type: "play", level: 3, card: 50 }).state;
  assert.equal(state.hearts, HEARTS - 1);
  assert.deepEqual(state.private.admin, [70], "his 12 and 33 were set aside");
  assert.deepEqual(state.missed, [
    { card: 12, by: "admin", under: 50 },
    { card: 33, by: "admin", under: 50 },
  ]);
  assert.deepEqual(state.last, { type: "miss", level: 3, card: 50, by: "kiriya", lower: [12, 33], event: state.event, at: state.last.at });
  assert.equal(state.lockUntil, state.last.at + MISS_LOCK_MS);
  // Shown on both sides (the set-aside cards are no secret now).
  assert.deepEqual(rules.view(state, "kiriya", { done: false }).missed.map((m) => m.card), [12, 33]);
  assert.equal(rules.view(state, "kiriya", { done: false }).theirs, 1);
});

test("Live: no play into a hand that's paused away, and a breath for both after a card too early", () => {
  const T = 1_000_000;
  let state = { ...withHands(readyBoth(start()), [50, 60], [12, 70]), level: 2 };
  const here = { kiriya: T - 1000, admin: T - 1000 };
  // He hasn't beaten for 21 s (his phone went to sleep): her play waits.
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 50 }, T, { kiriya: T, admin: T - 21_000 }), /paused/);
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 50 }, T, { kiriya: T, admin: null }), /paused/);
  // Her own phone gone quiet for 20 s counts too (no play from a phone the other one sees as paused).
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 50 }, T, { kiriya: T - 21_000, admin: T }), /paused/);
  // Both here: her 50 goes down over his 12 (a heart, and a breath for both, stamped by the server).
  state = play(state, "kiriya", { type: "play", level: 2, card: 50 }, T, here).state;
  assert.equal(state.last.type, "miss");
  assert.equal(state.last.at, T);
  assert.equal(state.lockUntil, T + MISS_LOCK_MS);
  refused(() => play(state, "kiriya", { type: "play", level: 2, card: 60 }, T + MISS_LOCK_MS - 1, here), /breath/);
  refused(() => play(state, "admin", { type: "play", level: 2, card: 70 }, T + 100, here), /breath/);
  state = play(state, "kiriya", { type: "play", level: 2, card: 60 }, T + MISS_LOCK_MS, here).state;
  assert.equal(state.last.type, "play");
  // The next level's hush clears any breath left over.
  state = play(state, "admin", { type: "play", level: 2, card: 70 }, T + MISS_LOCK_MS + 10, here).state;
  assert.equal(state.level, 3);
  const begun = readyBoth(state);
  assert.equal(begun.lockUntil, null);
});

test("Clearing levels: the next level deals one more card each; hearts come back after levels 3 and 6", () => {
  let state = readyBoth(start(4));
  const hearts = [];
  for (let level = 1; level <= 6; level += 1) {
    assert.equal(state.level, level);
    assert.equal(state.private.kiriya.length, level);
    if (level === 2) {
      // Lose one on purpose here: whoever's lowest card is the higher one plays first.
      const role = state.private.kiriya[0] > state.private.admin[0] ? "kiriya" : "admin";
      state = play(state, role, { type: "play", level, card: state.private[role][0] }).state;
      assert.equal(state.last.type, "miss");
    }
    const outcome = clearLevel(state);
    assert.equal(outcome.done, undefined);
    state = outcome.state;
    assert.equal(state.cleared, level);
    assert.equal(state.last.cleared, level);
    assert.equal(state.last.bonus, BONUS_AFTER.includes(level));
    assert.equal(state.phase, "ready");
    assert.deepEqual(state.ready, { kiriya: false, admin: false });
    assert.deepEqual(state.pile, []);
    hearts.push(state.hearts);
    state = readyBoth(state);
  }
  assert.deepEqual(hearts, [3, 2, 3, 3, 3, 4]);
});

test("No hearts left: the match ends, scored by the highest level cleared", () => {
  let state = { ...withHands(readyBoth(start()), [80, 90, 99], [1, 2, 3]), level: 3, cleared: 2, hearts: 1 };
  const outcome = play(state, "kiriya", { type: "play", level: 3, card: 80 });
  assert.deepEqual(outcome.done, { won: false, score: 2, level: 3, hearts: 0 });
  assert.equal(outcome.state.phase, "over");
  assert.equal(rules.turn(outcome.state), null);
  const view = rules.view(outcome.state, "admin", { done: true });
  assert.deepEqual(view.hands.kiriya, [90, 99]);
});

test("A full game played perfectly wins at level 8", () => {
  dice = seeded(1234);
  let state = start(1234);
  let done = null;
  for (let level = 1; level <= LEVELS; level += 1) {
    state = readyBoth(state);
    const outcome = clearLevel(state);
    state = outcome.state;
    done = outcome.done ?? null;
    if (level < LEVELS) assert.equal(done, null, `level ${level}`);
  }
  assert.deepEqual(done, { won: true, score: 8, hearts: 5 });
  assert.equal(state.phase, "over");
  assert.match(rules.notify({ state, by: "admin", to: "kiriya", names, what: "done", done }).body, /all 8 levels/);
  assert.equal(rules.notify({ state, by: "admin", to: "kiriya", names, what: "done", done: { won: false, score: 1, level: 2 } }).body, "1 level cleared together ♡ again?");
});

test("Stopping early: with nothing cleared it just goes away; later it scores the levels cleared", () => {
  assert.deepEqual(rules.end(start()), { ended: "abandoned" });
  assert.deepEqual(rules.end(play(start(), "kiriya", { type: "ready", level: 1 }).state), { ended: "abandoned" });
  assert.deepEqual(rules.end({ ...readyBoth(start()) }), { ended: "abandoned" }, "level 1 under way, nothing cleared: it won't count");
  assert.deepEqual(rules.end({ ...start(), level: 4, cleared: 3 }), { score: 3 });
  assert.equal(rules.notify({ state: start(), by: "kiriya", to: "admin", names, what: "move" }), null);
  assert.match(rules.notify({ state: start(), by: "kiriya", to: "admin", names, what: "start" }).body, /hush/);
});

test("Through the API: hands stay secret, ready together, plays landing at once keep the true order, a whole game", async () => {
  const api = await apiHarness();
  const her = await api.unlock("kiriya");
  const him = await api.unlock("admin");
  const cookie = { kiriya: her, admin: him };
  // Both have the game open (live: plays count only while you're both here).
  const beat = () => Promise.all([api.call(her, "me/duo/here", { body: { game: "hush" } }), api.call(him, "me/duo/here", { body: { game: "hush" } })]);
  await beat();
  let match = (await api.call(her, "me/duo/games/hush/start", { body: {} }, 201)).match;
  const look = async (role) => (await api.call(cookie[role], "me/duo/games/hush")).match;
  const herView = (await look("kiriya")).view;
  const hisView = (await look("admin")).view;
  assert.equal(herView.mine.length, 1);
  assert.equal(herView.theirs, 1);
  assert.equal(herView.private, undefined);
  assert.notDeepEqual(herView.mine, hisView.mine);
  // Both finish holding ready at the same moment.
  const readies = await Promise.all([api.move(her, match, { type: "ready", level: 1 }), api.move(him, match, { type: "ready", level: 1 })]);
  assert.deepEqual(readies.map((r) => r.status), [200, 200]);
  match = await look("kiriya");
  assert.equal(match.view.phase, "play");
  // Both play their card in the same instant: the server serialises them; whichever way it falls,
  // the result is consistent (either fine, or the lower card shown and a heart lost).
  const mine = { kiriya: (await look("kiriya")).view.mine[0], admin: (await look("admin")).view.mine[0] };
  const plays = await Promise.all([api.move(her, match, { type: "play", level: 1, card: mine.kiriya }), api.move(him, match, { type: "play", level: 1, card: mine.admin })]);
  match = await look("admin");
  const lower = mine.kiriya < mine.admin ? "kiriya" : "admin";
  if (plays.every((p) => p.status === 200)) {
    assert.equal(match.view.hearts, 3, "the lower one landed first");
    assert.equal(match.view.level, 2);
  } else {
    // The higher one landed first: a heart gone, the lower card shown, its play turned away.
    const refusedPlay = plays.find((p) => p.status !== 200);
    assert.match(refusedPlay.data.message, /gone by|already down/);
    assert.equal(match.view.hearts, 2);
    assert.equal(match.view.level, 2);
    assert.equal(match.view.last.type, "miss");
    assert.deepEqual(match.view.last.missed.map((m) => m.card), [mine[lower]]);
  }
  // Play the rest perfectly over HTTP.
  for (let guard = 0; guard < 200 && match.status === "active"; guard += 1) {
    const views = { kiriya: (await look("kiriya")).view, admin: (await look("admin")).view };
    match = await look("kiriya");
    if (match.view.phase === "ready") {
      for (const role of ["kiriya", "admin"]) if (!views[role].ready[role]) await api.move(cookie[role], match, { type: "ready", level: match.view.level });
      match = await look("kiriya");
      continue;
    }
    const role = !views.admin.mine.length || (views.kiriya.mine.length && views.kiriya.mine[0] < views.admin.mine[0]) ? "kiriya" : "admin";
    let result = await api.move(cookie[role], match, { type: "play", level: match.view.level, card: views[role].mine[0] });
    // After the card too early at the start: the breath, then on.
    if (result.status === 400 && /breath/.test(result.data.message)) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, result.data.match.view.lockUntil - Date.now()) + 20));
      await beat();
      result = await api.move(cookie[role], match, { type: "play", level: match.view.level, card: views[role].mine[0] });
    }
    assert.equal(result.status, 200, JSON.stringify(result.data));
    match = result.data;
  }
  assert.equal(match.status, "done");
  assert.equal(match.result.won, true);
  assert.equal(match.result.score, 8);
  assert.equal(match.result.coop, true);
  const after = await api.call(him, "me/duo/games/hush");
  assert.equal(after.stats.best, 8);
  assert.equal(after.stats.won, 1);
  assert.ok(after.match.view.hands, "the end shows everything");
  // He closes the game: a play from her waits until he's back.
  const next = (await api.call(her, "me/duo/games/hush/start", { body: {} }, 201)).match;
  await beat();
  await api.move(her, next, { type: "ready", level: 1 });
  await api.move(him, next, { type: "ready", level: 1 });
  await api.call(him, "me/duo/here", { body: { game: null } });
  const hand = (await look("kiriya")).view.mine;
  const waiting = await api.move(her, next, { type: "play", level: 1, card: hand[0] });
  assert.equal(waiting.status, 400);
  assert.match(waiting.data.message, /paused/);
  await beat();
  assert.equal((await api.move(her, next, { type: "play", level: 1, card: hand[0] })).status, 200);
  await api.call(her, `me/duo/matches/${next.id}/end`, { body: {} });
  // A new match nobody played yet ends without counting.
  const fresh = (await api.call(him, "me/duo/games/hush/start", { body: {} }, 201)).match;
  await api.move(him, fresh, { type: "ready", level: 1 });
  const ended = await api.call(him, `me/duo/matches/${fresh.id}/end`, { body: {} });
  assert.equal(ended.result.ended, "abandoned");
  assert.equal((await api.call(her, "me/duo/games/hush")).stats.played, 1, "only the won game: stopping with nothing cleared doesn't count");
});

// The real API, in memory (copied from scripts/test-duo.mjs).
async function apiHarness() {
  for (const name of ["DATABASE_URL", "kData_DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "QSTASH_TOKEN", "VAPID_PUBLIC_KEY", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CRON_SECRET", "OPENAI_API_KEY", "APNS_KEY", "ABLY_API_KEY", "GIPHY_API_KEY"])
    process.env[name] = "";
  const { hashPassphrase } = await import("../server/auth/passphrase.js");
  const phrases = { kiriya: randomBytes(12).toString("hex"), admin: randomBytes(12).toString("hex") };
  process.env.NODE_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.SITE_URL = "https://kiriya.love";
  process.env.SESSION_SECRET = randomBytes(32).toString("base64url");
  process.env.KIRIYA_PASSPHRASE_HASH = await hashPassphrase(phrases.kiriya);
  process.env.ADMIN_PASSPHRASE_HASH = await hashPassphrase(phrases.admin);
  globalThis.fetch = () => {
    throw new Error("External network is disabled in these tests");
  };
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const schema = await import("../server/db/schema.js");
  const client = new PGlite();
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: new URL("../server/db/migrations", import.meta.url).pathname });
  globalThis.__kiriyaDb = Promise.resolve({ db, driver: "pglite" });
  const handlers = await import("../api/index.js");
  const { default: app } = await import("../server/app.js");
  app.onError((error) => {
    throw error;
  });
  const request = (route, { method = "GET", cookie, body } = {}) => {
    const original = new URL(`/api/${route}`, "https://kiriya.love");
    const rewritten = new URL("/api", original);
    rewritten.searchParams.set("__route", original.pathname.slice(5));
    rewritten.searchParams.set("route", original.pathname.slice(5));
    return handlers[method](
      new Request(rewritten, {
        method,
        headers: { "x-kw": "1", ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  };
  return {
    async unlock(role) {
      const response = await request("session/unlock", { method: "POST", body: { passphrase: phrases[role] } });
      assert.equal(response.status, 200);
      return response.headers.get("set-cookie").split(";")[0];
    },
    async call(cookie, route, { body } = {}, status = 200) {
      const response = await request(route, { method: body === undefined ? "GET" : "POST", cookie, body });
      const data = await response.json();
      assert.equal(response.status, status, JSON.stringify(data));
      return data;
    },
    async move(cookie, match, move) {
      const response = await request(`me/duo/matches/${match.id}/move`, { method: "POST", cookie, body: { version: match.version, move } });
      return { status: response.status, data: await response.json() };
    },
  };
}
