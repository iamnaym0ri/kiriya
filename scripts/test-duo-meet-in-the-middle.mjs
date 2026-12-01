// meet in the middle (shared/duo/meet-in-the-middle.js; docs/refactor/TOGETHER.md): picking and
// taking back words, matching (case, spaces, accents, simple plurals), every refusal, the other
// one's word never in a view before both are in, a match to the end (and "so close" after ten), and
// one run through the real API with both playing at the same moment.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import rules, { MAX_ROUNDS, REVEAL_MS, WORD_MAX, sameWord, tidyWord, wordKey } from "../shared/duo/meet-in-the-middle.js";
import { DuoMoveError } from "../shared/duo/kit.js";

const refused = (fn, pattern, status) =>
  assert.throws(fn, (error) => error instanceof DuoMoveError && pattern.test(error.message) && (status == null || error.status === status));
const play = (state, role, move, now = 5000) => rules.move(state, { role, move, rng: Math.random, now });
const view = (state, role) => rules.view(state, role, { done: false });
const fresh = () => rules.setup({ first: "kiriya", starter: "kiriya", rng: Math.random, now: 0, options: {} });
const pick = (state, role, word, now) => play(state, role, { type: "pick", round: state.round, word }, now);

test("same word: case, spaces, dashes, accents, a/the and simple plurals don't matter", () => {
  for (const [a, b] of [
    ["Cat", "cats"],
    ["ice cream", "Ice-Cream"],
    ["icecream", "ice cream"],
    ["box", "boxes"],
    ["berry", "berries"],
    ["leaf", "leaves"],
    ["knife", "knives"],
    ["potato", "potatoes"],
    ["café", "cafe"],
    ["the moon", "moon"],
    ["a  hug", "hugs"],
    ["rock’n’roll", "rock'n'roll"],
    ["glass", "glasses"],
    ["bus", "buses"],
    ["wife", "wives"],
    ["wolf", "wolves"],
    ["fly", "flies"],
    ["hero", "heroes"],
    ["We’ll", "we'll"],
    ["church", "churches"],
    ["stomach", "stomachs"],
    ["monarch", "monarchs"],
    ["epoch", "epochs"],
    ["thief", "thieves"],
    ["scarf", "scarves"],
    ["quiz", "quizzes"],
  ])
    assert.ok(sameWord(a, b), `${a} = ${b}`);
  // Things that only look like plurals (QC round 3): none of these are the same word.
  for (const [a, b] of [
    ["car", "cares"],
    ["hat", "hates"],
    ["cat", "cut"],
    ["sun", "sunny"],
    ["", ""],
    ["bus", "bu"],
    ["glass", "glas"],
    ["news", "new"],
    ["café", "caves"],
    ["safe", "saves"],
    ["to", "toes"],
    ["hi", "his"],
    ["u", "us"],
    ["i", "is"],
    ["a", "as"],
    ["we'll", "well"],
    ["she'll", "shell"],
    ["gas", "ga"],
    ["yes", "ye"],
    ["this", "thi"],
    ["plus", "plu"],
    ["lens", "len"],
    ["cliff", "clives"],
    ["her", "hers"],
    ["our", "ours"],
    ["your", "yours"],
    ["sometime", "sometimes"],
    ["beside", "besides"],
    ["physic", "physics"],
    ["serf", "serves"],
  ])
    assert.ok(!sameWord(a, b), `${a} ≠ ${b}`);
  assert.equal(tidyWord("  Big   HUG "), "big hug");
  assert.equal(wordKey("The Sea-Side"), "seaside");
});

test("round one: both pick secretly; the round shows when the second word is in", () => {
  let state = fresh();
  assert.deepEqual(rules.turn(state), ["kiriya", "admin"]);
  state = pick(state, "kiriya", "  Pancakes ").state;
  assert.deepEqual(state.picked, { kiriya: true, admin: false });
  assert.deepEqual(rules.turn(state), ["admin"]);
  assert.equal(view(state, "kiriya").mine.word, "pancakes");
  const his = view(state, "admin");
  assert.equal(his.mine.word, null);
  assert.ok(!JSON.stringify(his).includes("pancake"), "her word isn't in his view");
  assert.equal(his.picked.kiriya, true, "he sees that she picked");
  const out = pick(state, "admin", "Ocean", 9000);
  state = out.state;
  assert.equal(out.done, undefined);
  assert.deepEqual(state.chain, [{ kiriya: "pancakes", admin: "ocean", match: false }]);
  assert.equal(state.round, 2);
  assert.equal(state.revealAt, 9000 + REVEAL_MS);
  assert.deepEqual(state.picked, { kiriya: false, admin: false });
  assert.deepEqual(state.private, { kiriya: { word: null }, admin: { word: null } });
  assert.match(rules.notify({ state, by: "admin", to: "kiriya", names: { admin: "Josh" }, what: "move" }).body, /Josh picked a word too/);
});

test("notifications: the second word of a round always; a first word from round two; a take-back never", () => {
  const names = { kiriya: "Kiriya", admin: "Josh" };
  const say = (state, by) => rules.notify({ state, by, to: by === "kiriya" ? "admin" : "kiriya", names, what: "move" });
  let state = fresh();
  assert.match(rules.notify({ state, by: "kiriya", to: "admin", names, what: "start" }).title, /Kiriya wants to play meet in the middle/);
  state = pick(state, "kiriya", "moon").state;
  assert.equal(say(state, "kiriya"), null, "round one's invite already asked for a word");
  state = pick(state, "admin", "cheese").state;
  assert.match(say(state, "admin").body, /Josh picked a word too. see what you both said/);
  state = pick(state, "admin", "crater").state;
  assert.match(say(state, "admin").body, /Josh picked a word ♡ what’s yours\? \(step 2\)/);
  state = play(state, "admin", { type: "unpick", round: 2 }).state;
  assert.equal(say(state, "admin"), null);
  assert.equal(say(state, "kiriya"), null, "never speaks for someone else's move");
});

test("every refusal, and taking a word back before theirs is in", () => {
  let state = pick(pick(fresh(), "kiriya", "pancakes").state, "admin", "ocean").state;
  refused(() => play(state, "kiriya", { type: "pick", round: 1, word: "waffle" }), /already showed/, 409);
  refused(() => play(state, "kiriya", { type: "pick", word: "waffle" }), /already showed/, 409);
  refused(() => pick(state, "kiriya", ""), /type a word/);
  refused(() => pick(state, "kiriya", "   "), /type a word/);
  refused(() => pick(state, "kiriya", "x".repeat(WORD_MAX + 1)), /shorter/);
  refused(() => pick(state, "kiriya", "1234"), /with letters/);
  refused(() => pick(state, "kiriya", "hi!!"), /just letters/);
  refused(() => pick(state, "kiriya", "<b>sea</b>"), /just letters/);
  refused(() => pick(state, "kiriya", "a b c d"), /three words at most/);
  refused(() => play(state, "kiriya", { type: "pick", round: 2, word: { toString: () => "boo" } }), /type a word/);
  refused(() => play(state, "kiriya", { type: "pick", round: "2", word: "boo" }), /already showed/);
  refused(() => pick(state, "kiriya", "Pancake"), /“pancakes” was already said/);
  refused(() => pick(state, "kiriya", "the oceans"), /“ocean” was already said/);
  // A look-alike isn't a repeat: after "ocean", "news" or "his" are fair words.
  const fair = pick(pick(fresh(), "kiriya", "new").state, "admin", "hi").state;
  assert.equal(pick(fair, "kiriya", "news").state.picked.kiriya, true);
  assert.equal(pick(fair, "admin", "his").state.picked.admin, true);
  refused(() => play(state, "kiriya", { type: "unpick", round: 2 }), /haven’t picked/);
  refused(() => play(state, "kiriya", { type: "guess" }), /isn’t part/);
  refused(() => play(state, "ghost", { type: "pick", round: 2, word: "boo" }), /who/);

  state = pick(state, "kiriya", "sea salt").state;
  refused(() => pick(state, "kiriya", "waffle"), /your word is in/);
  state = play(state, "kiriya", { type: "unpick", round: 2 }).state;
  assert.deepEqual(state.picked, { kiriya: false, admin: false });
  assert.equal(state.private.kiriya.word, null);
  state = pick(state, "kiriya", "beach brunch").state;
  state = pick(state, "admin", "Beach-Brunch").state;
  // The engine marks the match done; the chain shows the match.
  assert.equal(state.chain.at(-1).match, true);
  refused(() => pick(state, "kiriya", "more"), /already showed/);
});

test("a whole match: meeting in round 3 scores 3; ten rounds without is so close", () => {
  let state = fresh();
  const rounds = [
    ["pancakes", "ocean"],
    ["syrup", "waves"],
    ["honey", "Honey"],
  ];
  let done = null;
  for (const [hers, his] of rounds) {
    state = pick(state, "kiriya", hers).state;
    const out = pick(state, "admin", his);
    state = out.state;
    done = out.done ?? null;
  }
  assert.deepEqual(done, { won: true, score: 3, word: "honey" });
  assert.equal(state.chain.length, 3);
  assert.deepEqual(rules.turn(state), [], "nobody's move once you've met");
  assert.match(rules.notify({ state, by: "admin", to: "kiriya", names: {}, what: "done", done }).body, /same word! ♡ in 3 steps/);

  state = fresh();
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    state = pick(state, "kiriya", `pink${"a".repeat(round)}`).state;
    const out = pick(state, "admin", `blue${"a".repeat(round)}`);
    state = out.state;
    done = out.done ?? null;
    if (round < MAX_ROUNDS) assert.equal(done, null);
  }
  assert.deepEqual(done, { won: false, score: MAX_ROUNDS });
  assert.equal(state.chain.length, MAX_ROUNDS);
  assert.match(rules.notify({ state, by: "admin", to: "kiriya", names: {}, what: "done", done }).body, /ten steps of almost/);
});

for (const name of ["DATABASE_URL", "kData_DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "QSTASH_TOKEN", "VAPID_PUBLIC_KEY", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CRON_SECRET", "OPENAI_API_KEY", "APNS_KEY", "ABLY_API_KEY", "GIPHY_API_KEY"])
  process.env[name] = "";
const phrases = { kiriya: randomBytes(12).toString("hex"), admin: randomBytes(12).toString("hex") };

test("through the API: words at the same moment, hidden until both are in, the best is the fewest rounds", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const schema = await import("../server/db/schema.js");
  const { hashPassphrase } = await import("../server/auth/passphrase.js");
  process.env.NODE_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.SITE_URL = "https://kiriya.love";
  process.env.SESSION_SECRET = randomBytes(32).toString("base64url");
  process.env.KIRIYA_PASSPHRASE_HASH = await hashPassphrase(phrases.kiriya);
  process.env.ADMIN_PASSPHRASE_HASH = await hashPassphrase(phrases.admin);
  globalThis.fetch = () => {
    throw new Error("External network is disabled in these tests");
  };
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
    rewritten.search = original.search;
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
  const json = async (response, status = 200) => {
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
  const unlock = async (role) => (await request("session/unlock", { method: "POST", body: { passphrase: phrases[role] } })).headers.get("set-cookie").split(";")[0];
  const cookies = { kiriya: await unlock("kiriya"), admin: await unlock("admin") };
  const GAME = "meet-in-the-middle";
  const look = (role) => request(`me/duo/games/${GAME}`, { cookie: cookies[role] }).then((r) => json(r));
  // Concurrent: any version is fine, the move names its round.
  const send = (role, body, status = 200) => request(`me/duo/matches/${match.id}/move`, { method: "POST", cookie: cookies[role], body: { version: 0, move: body } }).then((r) => json(r, status));

  let match = (await request(`me/duo/games/${GAME}/start`, { method: "POST", cookie: cookies.kiriya, body: {} }).then((r) => json(r, 201))).match;
  assert.equal(match.turn, "both");
  const mine = await send("kiriya", { type: "pick", round: 1, word: "strawberry" });
  assert.equal(mine.turn, "admin");
  assert.equal(mine.view.mine.word, "strawberry");
  const his = await look("admin");
  assert.equal(his.match.view.picked.kiriya, true);
  assert.ok(!JSON.stringify(his).includes("strawberry"), "her word isn't on his wire");
  await send("admin", { type: "pick", round: 2, word: "early" }, 409);
  const shown = await send("admin", { type: "pick", round: 1, word: "rainbow" });
  assert.deepEqual(shown.view.chain, [{ kiriya: "strawberry", admin: "rainbow", match: false }]);
  assert.equal(shown.turn, "both");

  // Round two, both at the same moment: the server keeps them in order, and the round shows once.
  const [a, b] = await Promise.all([send("kiriya", { type: "pick", round: 2, word: "Sorbet" }), send("admin", { type: "pick", round: 2, word: "sorbets" })]);
  const last = a.version > b.version ? a : b;
  assert.equal(last.status, "done");
  assert.deepEqual([last.result.won, last.result.score, last.result.word], [true, 2, "sorbet"]);
  const after = await look("kiriya");
  assert.equal(after.stats.best, 2);
  assert.equal(after.match.view.chain.length, 2);

  // An unfinished one that's ended doesn't count as a best.
  match = (await request(`me/duo/games/${GAME}/start`, { method: "POST", cookie: cookies.admin, body: {} }).then((r) => json(r, 201))).match;
  await send("admin", { type: "pick", round: 1, word: "x-ray" });
  await send("kiriya", { type: "pick", round: 1, word: "yo-yo" });
  const ended = await request(`me/duo/matches/${match.id}/end`, { method: "POST", cookie: cookies.kiriya, body: {} }).then((r) => json(r));
  assert.equal(ended.result.ended, "stopped");
  assert.equal(ended.result.won, null);
  assert.equal((await look("admin")).stats.best, 2);
});
