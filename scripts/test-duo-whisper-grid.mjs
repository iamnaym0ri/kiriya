// whisper grid (docs/refactor/TOGETHER.md): the deal, every move and refusal, keys staying secret,
// winning, both ways of losing, and one game through the real API.
//   node --test scripts/test-duo-whisper-grid.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import rules, { deal } from "../shared/duo/whisper-grid.js";
import { DuoMoveError } from "../shared/duo/kit.js";
import { FAIR, FORMS, NOUNS, PARTS } from "../shared/duo/_words/nouns.js";
import { everydayIn } from "../shared/duo/_words/everyday.js";
import { lexicon } from "../shared/duo/_words/lexicon.js";
import { BLOOMS, CARDS, PETALS, TOTAL_BLOOMS, cleanClue, clueClash, clueShape, stem } from "../shared/duo/_words/whisper.js";

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const NAMES = { kiriya: "Kiriya", admin: "Josh" };
const begin = (seed = 1, first = "kiriya") => rules.setup({ first, starter: first, rng: seeded(seed), now: 0, options: {} });
const play = (state, role, move) => rules.move(state, { role, move, rng: seeded(2), now: 0 });
const refused = (state, role, move, pattern) => assert.throws(() => play(state, role, move), (error) => error instanceof DuoMoveError && pattern.test(error.message));
const other = (role) => (role === "kiriya" ? "admin" : "kiriya");
const marks = (state, role, mark) => [...state.private[role].key].flatMap((m, at) => (m === mark ? [at] : []));
/** A fair clue for this board: a word from the list that clashes with no card. */
const CHECK = { everyday: everydayIn(lexicon()), parts: PARTS, forms: FORMS, fair: FAIR };
const clueFor = (state, n = 0) => ["picnic", "sleepy", "cosy", "sparkly", "breakfast", "holiday", "winter", "pocket"].filter((word) => !clueClash(word, state.cards, CHECK))[n];

test("the nouns: about 400, short, plain, different", () => {
  assert.ok(NOUNS.length >= 380 && NOUNS.length <= 460, `${NOUNS.length}`);
  assert.equal(new Set(NOUNS).size, NOUNS.length);
  for (const noun of NOUNS) assert.match(noun, /^[a-z]{2,9}$/, noun);
});

test("the deal: 25 different cards, none inside another; 8 blooms and 2 thorns each; 13 to find", () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const { cards, keys } = deal(seeded(seed));
    assert.equal(cards.length, CARDS);
    assert.equal(new Set(cards).size, CARDS);
    for (const a of cards) for (const b of cards) if (a !== b) assert.ok(!a.includes(b) && stem(a) !== stem(b), `${a} / ${b}`);
    const count = (key, mark) => [...key].filter((m) => m === mark).length;
    for (const key of Object.values(keys)) {
      assert.equal(key.length, CARDS);
      assert.equal(count(key, "b"), BLOOMS);
      assert.equal(count(key, "t"), 2);
    }
    const blooms = [...Array(CARDS).keys()].filter((at) => keys.kiriya[at] === "b" || keys.admin[at] === "b");
    assert.equal(blooms.length, TOTAL_BLOOMS);
    const bothThorn = [...Array(CARDS).keys()].filter((at) => keys.kiriya[at] === "t" && keys.admin[at] === "t");
    assert.equal(bothThorn.length, 1);
    // Each one's other thorn is a bloom the other one needs found.
    for (const [mine, theirs] of [[keys.kiriya, keys.admin], [keys.admin, keys.kiriya]]) {
      const lone = [...Array(CARDS).keys()].find((at) => mine[at] === "t" && theirs[at] !== "t");
      assert.equal(theirs[lone], "b");
    }
  }
});

test("clues: one word, not a card, its plural, another form, or a compound's part", () => {
  const cards = ["cupcake", "fish", "rose", "sun", "pig", "kitten", "cat", "chick", "duckling", "pony", "owl"];
  const isWord = lexicon().has;
  const clash = (clue, list = cards) => clueClash(cleanClue(clue), list, CHECK);
  for (const [clue, card] of [["cupcake", "cupcake"], ["Cupcakes", "cupcake"], ["cup", "cupcake"], ["cake", "cupcake"], ["cakes", "cupcake"], ["goldfish", "fish"], ["fishes", "fish"], ["roses", "rose"], ["rosy", "rose"], ["sunny", "sun"], ["piglet", "pig"], ["kittens", "kitten"], ["cats", "cat"], ["duck", "duckling"], ["ponies", "pony"], ["sun-hat", "sun"], ["piggy-back", "pig"], ["owlet", "owl"]])
    assert.equal(clash(clue), card, `${clue} gives away ${card}`);
  // Plurals that don't just add an s.
  for (const [clue, card] of [["mice", "mouse"], ["geese", "goose"], ["leaves", "leaf"], ["wolves", "wolf"], ["scarves", "scarf"], ["cacti", "cactus"], ["octopi", "octopus"], ["snowmen", "snowman"]])
    assert.equal(clash(clue, [card]), card, `${clue} gives away ${card}`);
  // The plural (or a form) of a compound card's part.
  for (const [clue, card] of [["cones", "pinecone"], ["cakes", "cupcake"], ["cups", "teacup"], ["shells", "seashell"], ["stars", "starfish"], ["flowers", "sunflower"], ["pots", "teapot"], ["snowy", "snowman"]])
    assert.equal(clash(clue, [card]), card, `${clue} gives away ${card}`);
  // A card that only spells two words by chance keeps every clue fair (the screen can say so too).
  for (const [clue, card] of [["key", "monkey"], ["win", "window"], ["her", "feather"], ["den", "garden"], ["kit", "kitten"], ["ten", "kitten"], ["net", "magnet"], ["ace", "palace"], ["pal", "palace"], ["car", "carrot"], ["rot", "carrot"]])
    assert.equal(clash(clue, [card]), null, `${clue} is fair with ${card}`);
  for (const clue of ["prose", "scatter", "chicken", "category", "sparkly", "summer", "hide-and-seek", "café", "naïve"]) assert.equal(clash(clue), null, `${clue} is fair`);
  // Every compound card's parts are real words, and the parts list only names cards that exist.
  for (const [card, parts] of Object.entries(PARTS)) {
    assert.ok(NOUNS.includes(card), card);
    for (const part of parts) assert.ok(isWord(part) || part === "coco", `${card}: ${part}`);
  }
  assert.equal(clueClash("goldfish", ["fish"], { parts: PARTS }), null, "without the word list, compounds of a card can't be told");
  assert.equal(clueClash("cups", ["teacup"], { parts: PARTS }), "teacup", "a card's own parts need no word list");
  assert.equal(clueShape(cleanClue("  Picnic ")), null);
  assert.equal(cleanClue("S’more"), "s'more");
  assert.equal(cleanClue("Café"), "cafe");
  assert.equal(cleanClue("naïve"), "naive");
  assert.equal(clueShape("s'more"), null);
  for (const [raw, why] of [["", /one word/], ["two words", /one word/], ["picnic2", /letters only/], ["☆", /letters only/], ["a", /longer/], ["x".repeat(21), /shorter/]]) assert.match(clueShape(cleanClue(raw)), why, raw);
});

test("clues: everyday words that only look like a card's form or a compound stay fair", () => {
  const fair = (clue, card) => assert.equal(clueClash(cleanClue(clue), [card], CHECK), null, `${clue} is fair with ${card}`);
  const gives = (clue, card) => assert.equal(clueClash(cleanClue(clue), [card], CHECK), card, `${clue} gives away ${card}`);
  // No "-et" ending any more (owlet is listed on its own).
  for (const [clue, card] of [["rock", "rocket"], ["plan", "planet"], ["jack", "jacket"], ["blank", "blanket"], ["tick", "ticket"], ["trump", "trumpet"], ["buck", "bucket"], ["bask", "basket"], ["helm", "helmet"], ["lock", "locket"], ["socket", "sock"], ["ballet", "ball"], ["cabinet", "cabin"], ["cornet", "corn"], ["plummet", "plum"]]) fair(clue, card);
  gives("owlet", "owl");
  gives("owlets", "owl");
  // Short words: no silent-e or -y guesses (seed and seer aren't "see", poppy isn't "pop", lad isn't "lady").
  for (const [clue, card] of [["seed", "seesaw"], ["seer", "seesaw"], ["poppy", "popcorn"], ["lad", "ladybug"], ["busy", "bus"], ["carry", "car"], ["beer", "bee"], ["pier", "pie"], ["pantry", "pancake"], ["pop", "poppy"]]) fair(clue, card);
  // Compounds need an everyday leftover, and a longer one next to a short card.
  for (const [clue, card] of [["cartoon", "car"], ["started", "star"], ["pigeon", "pig"], ["important", "ant"], ["pleasant", "ant"], ["carpet", "car"], ["belly", "bell"], ["corner", "corn"]]) fair(clue, card);
  for (const [clue, card] of [["goldfish", "fish"], ["bedroom", "bed"], ["catfish", "cat"], ["beehive", "bee"], ["anteater", "ant"], ["honeybee", "honey"], ["sunny", "sun"], ["piglet", "pig"], ["pig", "piglet"], ["doggy", "dog"], ["pup", "puppy"], ["rosy", "rose"], ["snowy", "snow"], ["cloudy", "cloud"]]) gives(clue, card);
});

test("a clue: only the whisperer, only when it's time, a fair word and a sensible number", () => {
  const state = begin(3, "kiriya");
  assert.equal(rules.turn(state), "kiriya");
  const fair = clueFor(state);
  refused(state, "admin", { type: "clue", word: fair, count: 1 }, /their turn to whisper/);
  refused(state, "kiriya", { type: "clue", word: state.cards[4], count: 1 }, /too close/);
  refused(state, "kiriya", { type: "clue", word: `${state.cards[4]}s`, count: 1 }, /too close/);
  refused(state, "kiriya", { type: "clue", word: "two words", count: 1 }, /one word/);
  refused(state, "kiriya", { type: "clue", word: "", count: 1 }, /one word/);
  refused(state, "kiriya", { type: "clue", word: fair, count: 0 }, /1 to 8/);
  refused(state, "kiriya", { type: "clue", word: fair, count: 9 }, /1 to 8/);
  refused(state, "kiriya", { type: "clue", word: fair, count: 1.5 }, /1 to 8/);
  refused(state, "kiriya", { type: "clue", word: fair }, /1 to 8/);
  refused(state, "kiriya", { type: "clue", word: fair, count: "2" }, /1 to 8/);
  refused(state, "kiriya", { type: "clue", word: fair, count: [2] }, /1 to 8/);
  refused(state, "kiriya", { type: "guess", at: 0 }, /wait for a whisper/);
  refused(state, "kiriya", { type: "stop" }, /wait for a whisper/);
  refused(state, "kiriya", { type: "wink" }, /isn’t a whisper grid move/);
  refused(state, "kiriya", null, /isn’t a whisper grid move/);
  const { state: next } = play(state, "kiriya", { type: "clue", word: ` ${fair.toUpperCase()} `, count: 2 });
  assert.deepEqual(next.clue, { word: fair, count: 2 });
  assert.equal(next.phase, "guess");
  assert.equal(rules.turn(next), "admin");
  refused(next, "kiriya", { type: "clue", word: fair, count: 1 }, /waiting to be guessed/);
});

test("guessing: blooms keep going, a leaf ends the turn (a petal falls, roles swap), stop after one", () => {
  let state = begin(4, "kiriya");
  state = play(state, "kiriya", { type: "clue", word: clueFor(state), count: 2 }).state;
  refused(state, "kiriya", { type: "guess", at: 0 }, /partner is guessing/);
  refused(state, "admin", { type: "stop" }, /at least one/);
  refused(state, "admin", { type: "guess", at: 25 }, /pick a card/);
  refused(state, "admin", { type: "guess", at: -1 }, /pick a card/);
  refused(state, "admin", { type: "guess", at: "x" }, /pick a card/);
  // Nothing that merely turns into 0 counts as card 0.
  for (const at of [null, "", [], "0", false, undefined]) refused(state, "admin", { type: "guess", at }, /pick a card/);
  const [bloom, bloom2] = marks(state, "kiriya", "b");
  state = play(state, "admin", { type: "guess", at: bloom }).state;
  assert.equal(state.bloomed[bloom], "kiriya");
  assert.equal(state.phase, "guess", "a bloom: keep going");
  refused(state, "admin", { type: "guess", at: bloom }, /already blooming/);
  state = play(state, "admin", { type: "guess", at: bloom2 }).state;
  const leaf = marks(state, "kiriya", "n")[0];
  const after = play(state, "admin", { type: "guess", at: leaf }).state;
  assert.equal(after.petals, PETALS - 1);
  assert.equal(after.phase, "clue");
  assert.equal(after.giver, "admin", "roles swap");
  assert.deepEqual(after.tried.kiriya, [leaf]);
  assert.deepEqual(after.turns[0].picks.map((pick) => pick.hit), ["bloom", "bloom", "leaf"]);
  assert.equal(after.turns[0].ended, "leaf");
  // Stopping after a pick ends the turn the same way.
  const stopped = play(state, "admin", { type: "stop" }).state;
  assert.equal(stopped.petals, PETALS - 1);
  assert.equal(stopped.giver, "admin");
  assert.equal(stopped.turns[0].ended, "stop");
  // A card that was a leaf on her key can't be picked again for her clues.
  let back = play(after, "admin", { type: "clue", word: clueFor(after), count: 1 }).state;
  back = play(back, "kiriya", { type: "guess", at: marks(back, "admin", "n").find((at) => !back.bloomed[at]) }).state;
  back = play(back, "kiriya", { type: "clue", word: clueFor(back, 1), count: 1 }).state;
  refused(back, "admin", { type: "guess", at: leaf }, /a leaf on this key/);
});

test("a thorn on the whisperer's key loses at once (a thorn on the guesser's own key doesn't)", () => {
  let state = begin(5, "kiriya");
  state = play(state, "kiriya", { type: "clue", word: clueFor(state), count: 1 }).state;
  const herLoneThorn = marks(state, "kiriya", "t").find((at) => state.private.admin.key[at] !== "t");
  const { state: lost, done } = play(state, "admin", { type: "guess", at: herLoneThorn });
  assert.deepEqual(done, { won: false, thorn: herLoneThorn, found: 0, total: TOTAL_BLOOMS });
  assert.equal(lost.phase, "over");
  assert.equal(rules.turn(lost), null);
  // His own lone thorn is one of her blooms: picking it on her clue is a bloom.
  const hisLoneThorn = marks(state, "admin", "t").find((at) => state.private.kiriya.key[at] !== "t");
  assert.equal(play(state, "admin", { type: "guess", at: hisLoneThorn }).state.bloomed[hisLoneThorn], "kiriya");
});

test("a whole game won: every bloom on both keys, petals left are the score", () => {
  let state = begin(6, "admin");
  let turns = 0;
  for (let guard = 0; guard < 40 && state.phase !== "over"; guard += 1) {
    const giver = state.giver;
    const left = marks(state, giver, "b").filter((at) => !state.bloomed[at]);
    state = play(state, giver, { type: "clue", word: clueFor(state, turns % 3), count: left.length }).state;
    let outcome;
    for (const at of left) {
      outcome = play(state, other(giver), { type: "guess", at });
      state = outcome.state;
    }
    turns += 1;
    if (outcome.done) {
      assert.deepEqual(outcome.done, { won: true, score: PETALS - turns + 1, found: TOTAL_BLOOMS, total: TOTAL_BLOOMS });
      break;
    }
    // Clearing a key ends the turn by itself.
    assert.equal(state.phase, "clue");
    assert.equal(state.turns.at(-1).ended, "cleared");
  }
  assert.equal(state.phase, "over");
  assert.equal(turns, 2, "two careful whispers find everything");
  assert.equal(state.bloomed.filter(Boolean).length, TOTAL_BLOOMS);
  // After her key is cleared he keeps whispering (she has nothing left to whisper about).
});

test("when one key is all found, the other whispers every turn", () => {
  let state = begin(7, "kiriya");
  // Her blooms, the ones on both keys first, so the last is hers alone.
  const shared = (at) => state.private.admin.key[at] === "b";
  const hers = marks(state, "kiriya", "b").sort((a, b) => shared(b) - shared(a));
  state = play(state, "kiriya", { type: "clue", word: clueFor(state), count: 8 }).state;
  for (const at of hers.slice(0, -1)) state = play(state, "admin", { type: "guess", at }).state;
  // Josh's last guess for her: a leaf. Now Josh whispers…
  state = play(state, "admin", { type: "guess", at: marks(state, "kiriya", "n").find((at) => state.private.admin.key[at] === "n") }).state;
  assert.equal(state.giver, "admin");
  // …she finds all of his that are left; his key is cleared, the turn ends, and it's her turn again.
  state = play(state, "admin", { type: "clue", word: clueFor(state), count: 1 }).state;
  const hisLeft = marks(state, "admin", "b").filter((at) => !state.bloomed[at]);
  for (const at of hisLeft) state = play(state, "kiriya", { type: "guess", at }).state;
  assert.equal(state.giver, "kiriya");
  assert.equal(state.phase, "clue");
  assert.equal(state.turns.at(-1).ended, "cleared");
  const last = hers.at(-1);
  assert.ok(!state.bloomed[last]);
  // She has one left; give it, he finds it, and that's every bloom.
  state = play(state, "kiriya", { type: "clue", word: clueFor(state), count: 1 }).state;
  const { done } = play(state, "admin", { type: "guess", at: last });
  assert.equal(done.won, true);
  assert.equal(done.score, PETALS - 2);
});

test("out of petals: ten turns without finding everything is a gentle loss", () => {
  let state = begin(8, "kiriya");
  let result;
  for (let turn = 0; turn < PETALS; turn += 1) {
    const giver = state.giver;
    state = play(state, giver, { type: "clue", word: clueFor(state), count: 1 }).state;
    const guess = other(giver);
    const leaf = marks(state, giver, "n").find((at) => !state.bloomed[at] && !state.tried[giver].includes(at));
    result = play(state, guess, { type: "guess", at: leaf });
    state = result.state;
  }
  assert.deepEqual(result.done, { won: false, found: 0, total: TOTAL_BLOOMS, out: true });
  assert.equal(state.petals, 0);
  assert.equal(rules.turn(state), null);
  assert.deepEqual(rules.end(state), { found: 0, total: TOTAL_BLOOMS });
});

test("secrets: only your own key until the game is over, then both", () => {
  let state = begin(9, "kiriya");
  for (const role of ["kiriya", "admin"]) {
    const seen = rules.view(state, role, { done: false });
    const text = JSON.stringify(seen);
    assert.equal(seen.mine, state.private[role].key);
    assert.equal(seen.keys, null);
    assert.ok(!("private" in seen));
    assert.ok(!text.includes(state.private[other(role)].key), "their key never shows");
  }
  state = play(state, "kiriya", { type: "clue", word: clueFor(state), count: 1 }).state;
  assert.ok(!JSON.stringify(rules.view(state, "admin", { done: false })).includes(state.private.kiriya.key));
  const thorn = marks(state, "kiriya", "t")[0];
  const { state: over } = play(state, "admin", { type: "guess", at: thorn });
  const end = rules.view(over, "admin", { done: true });
  assert.deepEqual(end.keys, { kiriya: state.private.kiriya.key, admin: state.private.admin.key });
});

test("notifications: the whisper itself, the turn coming back, and the ending", () => {
  let state = begin(10, "kiriya");
  assert.equal(rules.notify({ state, by: "kiriya", to: "admin", names: NAMES, what: "start" }), null, "she whispers first: no need to wake him yet");
  assert.deepEqual(rules.notify({ state, by: "admin", to: "kiriya", names: NAMES, what: "start" }), { title: "whisper grid ♡", body: "Josh wants to play ♡ you whisper first" });
  const word = clueFor(state);
  state = play(state, "kiriya", { type: "clue", word, count: 2 }).state;
  // Her first whisper carries the invite (the engine held the "wants to play" back for it).
  assert.deepEqual(rules.notify({ state, by: "kiriya", to: "admin", names: NAMES, what: "move" }), { title: "Kiriya wants to play whisper grid ♡", body: `she whispered “${word}” · 2 · your guess ♡` });
  // Picks don't buzz anyone (the engine sends whatever text the rules give, so they give none).
  const bloom = marks(state, "kiriya", "b")[0];
  const picked = play(state, "admin", { type: "guess", at: bloom }).state;
  assert.equal(rules.notify({ state: picked, by: "admin", to: "kiriya", names: NAMES, what: "move" }), undefined);
  // He ends his turn: now it's his to whisper, and she has nothing to do: no text for her.
  let turn = play(picked, "admin", { type: "stop" }).state;
  assert.equal(rules.notify({ state: turn, by: "admin", to: "kiriya", names: NAMES, what: "move" }), undefined);
  const word2 = clueFor(turn, 1);
  turn = play(turn, "admin", { type: "clue", word: word2, count: 1 }).state;
  assert.deepEqual(rules.notify({ state: turn, by: "admin", to: "kiriya", names: NAMES, what: "move" }), { title: "whisper grid ♡", body: `Josh whispered “${word2}” · 1 ♡` });
  const names = { ...NAMES };
  const won = { won: true, score: 1, found: 13, total: 13 };
  assert.equal(rules.notify({ state, by: "admin", to: "kiriya", names, what: "done", done: won }).body, "you found every bloom together ♡ 1 petal left");
  assert.match(rules.notify({ state, by: "admin", to: "kiriya", names, what: "done", done: { won: false, thorn: 3, found: 4, total: 13 } }).body, /a thorn/);
  assert.match(rules.notify({ state, by: "admin", to: "kiriya", names, what: "done", done: { won: false, out: true, found: 9, total: 13 } }).body, /out of petals: 9 of 13/);
});

// ---------- through the real API ----------

for (const name of ["DATABASE_URL", "kData_DATABASE_URL", "BLOB_READ_WRITE_TOKEN", "QSTASH_TOKEN", "VAPID_PUBLIC_KEY", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CRON_SECRET", "OPENAI_API_KEY", "APNS_KEY", "ABLY_API_KEY", "GIPHY_API_KEY"])
  process.env[name] = "";
const phrases = { kiriya: randomBytes(12).toString("hex"), admin: randomBytes(12).toString("hex") };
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

function request(route, { method = "GET", cookie, body } = {}) {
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
}
const json = async (response, status = 200) => {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
};
async function unlock(role) {
  const response = await request("session/unlock", { method: "POST", body: { passphrase: phrases[role] } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

test("through the API: whisper, guess, the turn swaps, a thorn ends it, both keys revealed", async () => {
  const cookies = { kiriya: await unlock("kiriya"), admin: await unlock("admin") };
  const GAME = "whisper-grid";
  const look = (role) => request(`me/duo/games/${GAME}`, { cookie: cookies[role] }).then((r) => json(r));
  const move = (role, match, value, status = 200) => request(`me/duo/matches/${match.id}/move`, { method: "POST", cookie: cookies[role], body: { version: match.version, move: value } }).then((r) => json(r, status));
  const started = await request(`me/duo/games/${GAME}/start`, { method: "POST", cookie: cookies.kiriya, body: {} }).then((r) => json(r, 201));
  let match = started.match;
  assert.equal(match.turn, "kiriya");
  const herKey = match.view.mine;
  const his = await look("admin");
  assert.notEqual(his.match.view.mine, herKey);
  assert.ok(!JSON.stringify(his).includes(herKey), "her key never reaches his phone");
  const clash = await move("kiriya", match, { type: "clue", word: match.view.cards[0], count: 1 }, 400);
  assert.match(clash.message, /too close/);
  const word = clueFor({ cards: match.view.cards });
  match = await move("kiriya", match, { type: "clue", word, count: 1 });
  assert.equal(match.turn, "admin");
  const stale = await move("admin", { ...match, version: 0 }, { type: "guess", at: 0 }, 409);
  assert.equal(stale.match.version, match.version);
  const bloom = [...herKey].findIndex((mark) => mark === "b");
  let seen = (await look("admin")).match;
  seen = await move("admin", seen, { type: "guess", at: bloom });
  assert.equal(seen.view.bloomed[bloom], "kiriya");
  seen = await move("admin", seen, { type: "stop" });
  assert.equal(seen.turn, "admin", "Josh whispers next");
  assert.equal(seen.view.petals, PETALS - 1);
  seen = await move("admin", seen, { type: "clue", word: clueFor({ cards: seen.view.cards }, 1), count: 1 });
  const hisKey = seen.view.mine;
  // The thorn on both keys (his other one is one of her blooms, maybe already found).
  const thorn = [...hisKey].findIndex((mark, at) => mark === "t" && herKey[at] === "t");
  let hers = (await look("kiriya")).match;
  hers = await move("kiriya", hers, { type: "guess", at: thorn });
  assert.equal(hers.status, "done");
  assert.equal(hers.result.won, false);
  assert.equal(hers.result.coop, true);
  assert.deepEqual(hers.view.keys, { kiriya: herKey, admin: hisKey });
  const after = await look("admin");
  assert.equal(after.stats.played, 1);
  assert.equal(after.stats.best, null, "a lost game sets no best");
  await client.close();
});
