// Plays the live agent's two-player games (one in common, hush) in two Playwright WebKit phones at
// once, one signed in as Kiriya and one as Josh, and saves screenshots of every stage. Run it
// against your own dev server, inside a slot:
//   ~/.cache/kiriya-agents/slot.sh node scripts/verify-duo-live.mjs race|trial|hush [--narrow]
// --narrow: 375 pt wide (iPhone mini) instead of 390. Heights leave out the safe areas the app pads.
// Env: VERIFY_BASE_URL (default http://localhost:5334), VERIFY_OUT (default .lab/duo-live).
import { mkdir } from "node:fs/promises";
import { webkit } from "playwright";

const BASE = process.env.VERIFY_BASE_URL ?? "http://localhost:5334";
const scenario = process.argv[2] ?? "race";
const narrow = process.argv.includes("--narrow");
const calm = process.argv.includes("--calm");
const size = narrow ? { width: 375, height: 812 - 44 - 34 } : { width: 390, height: 844 - 47 - 34 };
const OUT = `${process.env.VERIFY_OUT ?? new URL("../.lab/duo-live/", import.meta.url).pathname}${scenario}-${size.width}/`;
await mkdir(OUT, { recursive: true });

const browser = await webkit.launch();
const errors = [];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.log(`[${scenario} ${size.width}]`, ...args);

async function phone(role) {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    reducedMotion: calm ? "reduce" : "no-preference",
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  const unlock = await context.request.post(`${BASE}/api/session/unlock`, { headers: { "x-kw": "1" }, data: { passphrase: role } });
  if (unlock.status() !== 200) throw new Error(`unlock ${role}: ${unlock.status()}`);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(`${role}: ${error.message}`));
  page.on("console", (message) => message.type() === "error" && !/Failed to load resource|ably/i.test(message.text()) && errors.push(`${role} console: ${message.text()}`));
  return { role, context, page };
}
const api = (p, path, body) =>
  body === undefined ? p.context.request.get(`${BASE}/api${path}`).then((r) => r.json()) : p.context.request.post(`${BASE}/api${path}`, { headers: { "x-kw": "1" }, data: body }).then((r) => r.json());
/** Back to the lobby: end any live match, then start and drop an untouched one (abandoned matches
 * aren't shown, so the lobby comes back). */
async function clear(p, game) {
  const now = await api(p, `/me/duo/games/${game}`);
  if (now.match?.status === "active") await api(p, `/me/duo/matches/${now.match.id}/end`, {});
  const fresh = await api(p, `/me/duo/games/${game}/start`, {});
  await api(p, `/me/duo/matches/${fresh.match.id}/end`, {});
}
async function open(p, game) {
  await p.page.goto(`${BASE}/world/play?app=1&duo=${game}`);
  await p.page.locator(".duo").waitFor();
  await p.page.evaluate(() => document.fonts.ready);
}
const shot = async (p, name) => {
  await p.page.screenshot({ path: `${OUT}${name}-${p.role}.png` });
  log("shot", `${name}-${p.role}`);
};
async function tapAt(p, locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("nothing to tap");
  await p.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.page.mouse.down();
  await p.page.mouse.up();
}

// ---------- one in common ----------

/** The picture this phone's card shares with the middle card (by its accessible name), or null. */
const commonName = (p) =>
  p.page.evaluate(() => {
    const names = (label) => [...document.querySelectorAll(`.oic-card[aria-label="${label}"] .oic-sym`)].map((el) => el.getAttribute("aria-label"));
    const middle = names("the middle card").length ? names("the middle card") : names("the next card");
    const mine = new Set(names("your card"));
    return middle.find((name) => mine.has(name)) ?? null;
  });
const wrongName = (p) => p.page.evaluate(() => [...document.querySelectorAll('.oic-card[aria-label="your card"] .oic-sym')].map((el) => el.getAttribute("aria-label")));
const symbol = (p, card, name) => p.page.locator(`.oic-card[aria-label="${card}"] .oic-sym[aria-label="${name}"]`);
const middleOpen = (p) => p.page.locator('.oic-card[aria-label="the middle card"] button.oic-sym:not([aria-disabled])').first();

async function race() {
  const her = await phone("kiriya");
  const him = await phone("admin");
  await clear(her, "one-in-common");
  await open(him, "one-in-common");
  await open(her, "one-in-common");
  await her.page.locator(".duo-seat__here").waitFor({ timeout: 16000 });
  await wait(400);
  await shot(her, "01-lobby-both-here");
  await shot(him, "01-lobby");
  const picked = await her.page.locator('.duo-choice__pill[aria-checked="true"]').textContent();
  log("default mode with him here:", picked);
  await her.page.locator(".duo-button--big").click();
  await her.page.locator(".live-wait, .oic").first().waitFor();
  await shot(her, "02-both-here");
  await her.page.locator(".oic__count").waitFor();
  await him.page.locator(".oic__count").waitFor();
  await wait(250);
  await shot(her, "03-countdown");
  await shot(him, "03-countdown");
  let round = 0;
  for (;;) {
    const done = await her.page.locator(".oic-end").count();
    if (done) break;
    await Promise.all([middleOpen(her).waitFor({ timeout: 15000 }), middleOpen(him).waitFor({ timeout: 15000 })]).catch(() => null);
    if (await her.page.locator(".oic-end").count()) break;
    round += 1;
    const [a, b] = await Promise.all([commonName(her), commonName(him)]);
    if (!a || !b) {
      await wait(200);
      continue;
    }
    if (round === 1) {
      // Both tap at the same moment: one takes it, the other hears "so close".
      const [ta, tb] = [symbol(her, "the middle card", a), symbol(him, "the middle card", b)];
      const [boxA, boxB] = await Promise.all([ta.boundingBox(), tb.boundingBox()]);
      await Promise.all([her.page.mouse.move(boxA.x + boxA.width / 2, boxA.y + boxA.height / 2), him.page.mouse.move(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2)]);
      await Promise.all([her.page.mouse.down(), him.page.mouse.down()]);
      await Promise.all([her.page.mouse.up(), him.page.mouse.up()]);
      await wait(40);
      await Promise.all([shot(her, "04-tie-tapped"), shot(him, "04-tie-tapped")]);
      await wait(250);
      await Promise.all([shot(her, "05-tie-moment"), shot(him, "05-tie-moment")]);
      log("tie banners:", await her.page.locator(".oic__banner").textContent(), "|", await him.page.locator(".oic__banner").textContent());
      continue;
    }
    if (round === 2) {
      // A slip: she taps a wrong picture on her card and freezes; then he takes it.
      const all = await wrongName(her);
      const wrong = all.find((name) => name !== a);
      await tapAt(her, symbol(her, "your card", wrong));
      await wait(180);
      await shot(her, "06-frozen");
      await wait(400);
      await tapAt(him, symbol(him, "the middle card", b));
      await wait(350);
      await Promise.all([shot(her, "07-he-got-it"), shot(him, "07-he-got-it")]);
      continue;
    }
    // The rest: whoever "spots" it first, with a little human delay.
    const herDelay = 250 + ((round * 137) % 500);
    const hisDelay = 250 + ((round * 211) % 520);
    const first = herDelay <= hisDelay ? [her, a, "your card"] : [him, b, "the middle card"];
    await wait(Math.min(herDelay, hisDelay));
    await tapAt(first[0], symbol(first[0], first[2], first[1])).catch(() => null);
    if (round === 4) {
      await wait(300);
      await Promise.all([shot(her, "08-moment"), shot(him, "08-moment")]);
    }
    await wait(300);
  }
  await her.page.locator(".oic-end").waitFor();
  await him.page.locator(".oic-end").waitFor({ timeout: 8000 });
  await wait(900);
  await shot(her, "09-results");
  await shot(him, "09-results");
  // The menu, and "again ♡" starts another race.
  await her.page.locator(".duo-menu-button").click();
  await wait(300);
  await shot(her, "10-menu-done");
  await her.page.keyboard.press("Escape");
}

async function trial() {
  const her = await phone("kiriya");
  const him = await phone("admin");
  await clear(her, "one-in-common");
  await api(him, "/me/duo/here", { game: null });
  await open(her, "one-in-common");
  await wait(600);
  const picked = await her.page.locator('.duo-choice__pill[aria-checked="true"]').textContent();
  log("default mode with him away:", picked);
  await shot(her, "01-lobby-away");
  await her.page.locator(".duo-choice__pill", { hasText: "time trial" }).click();
  await her.page.locator(".duo-button--big").click();
  await her.page.locator(".oic-intro").waitFor();
  await shot(her, "02-intro");
  await her.page.locator(".oic-intro .duo-button").click();
  await her.page.locator(".oic__count").waitFor();
  await wait(300);
  await shot(her, "03-countdown");
  await playRun(her, { slips: [2, 9], shotAt: 9, name: "04-slip" });
  await her.page.locator(".live-wait").waitFor();
  await wait(1200);
  await shot(her, "05-finished-waiting");
  // He arrives later and plays his.
  await open(him, "one-in-common");
  await him.page.locator(".oic-intro").waitFor();
  await shot(him, "06-intro-she-played");
  await him.page.locator(".oic-intro .duo-button").click();
  await him.page.locator(".oic__count").waitFor();
  await playRun(him, { slips: [5], shotAt: 12, name: "07-his-run", gap: 260 });
  await him.page.locator(".oic-end").waitFor();
  await wait(1000);
  await shot(him, "08-results");
  await her.page.locator(".oic-end").waitFor({ timeout: 8000 });
  await wait(1000);
  await shot(her, "08-results");
}

async function playRun(p, { slips = [], shotAt = -1, name, gap = 180 }) {
  await p.page.locator('.oic-card[aria-label="the next card"]').waitFor({ timeout: 8000 });
  for (let step = 0; step < 20; step += 1) {
    const right = await commonName(p);
    if (slips.includes(step)) {
      const wrong = (await wrongName(p)).find((n) => n !== right);
      await tapAt(p, symbol(p, "your card", wrong));
      if (step === shotAt) {
        await wait(120);
        await shot(p, name);
      }
      await wait(120);
    }
    await tapAt(p, symbol(p, "the next card", right));
    if (step === shotAt && !slips.includes(step)) {
      await wait(150);
      await shot(p, name);
    }
    await wait(gap);
  }
}

// ---------- hush ----------

const lowest = async (p) => {
  const label = await p.page.locator(".hush-play").getAttribute("aria-label", { timeout: 1500 }).catch(() => null);
  return label ? Number(label.match(/(\d+)$/)[1]) : null;
};
async function hold(p, ms = 1750) {
  const stone = p.page.locator(".hush-stone:not([disabled])");
  await stone.waitFor({ timeout: 15000 });
  const box = await stone.boundingBox();
  await p.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.page.mouse.down();
  await wait(ms);
  await p.page.mouse.up();
}
const level = (p) => p.page.locator(".hush__level b").textContent().then(Number);
async function readyBoth(her, him, { shots = null } = {}) {
  await Promise.all([her.page.locator(".hush-stone").waitFor({ timeout: 15000 }), him.page.locator(".hush-stone").waitFor({ timeout: 15000 })]);
  if (shots) {
    await wait(400);
    await Promise.all([shot(her, `${shots}-ready`), shot(him, `${shots}-ready`)]);
    const stone = her.page.locator(".hush-stone");
    const box = await stone.boundingBox();
    await her.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await her.page.mouse.down();
    await wait(800);
    await shot(her, `${shots}-holding`);
    await wait(950);
    await her.page.mouse.up();
    await wait(1200);
    await Promise.all([shot(her, `${shots}-she-is-ready`), shot(him, `${shots}-she-is-ready`)]);
  } else await hold(her);
  await hold(him);
}
/** Plays until the level changes or the match ends. `wrongFirst`: the higher of the two lowest goes first once. */
async function playLevel(her, him, { wrongFirst = false, shots = null, pauseAt = -1 } = {}) {
  const start = await level(her);
  let plays = 0;
  for (let guard = 0; guard < 60; guard += 1) {
    if (await her.page.locator(".hush--end").count()) return "end";
    if ((await level(her).catch(() => start)) !== start || (await her.page.locator(".hush-stone").count())) return "next";
    const [a, b] = await Promise.all([lowest(her), lowest(him)]);
    if (a == null && b == null) {
      await wait(400);
      continue;
    }
    let who = a == null ? him : b == null ? her : a < b ? her : him;
    if (wrongFirst && a != null && b != null) {
      who = a < b ? him : her;
      wrongFirst = false;
    }
    const ready = who.page.locator(".hush-play[data-can]");
    if (!(await ready.waitFor({ timeout: 12000 }).then(() => true, () => false))) continue;
    if (plays === pauseAt) {
      // He steps away for a moment: her table pauses.
      await him.page.goto("about:blank");
      await her.page.locator(".live-wait[data-overlay]").waitFor({ timeout: 20000 });
      await wait(300);
      await shot(her, "hush-09-paused");
      await open(him, "hush");
      await her.page.locator(".live-wait[data-overlay]").waitFor({ state: "detached", timeout: 30000 });
      await him.page.locator(".hush-play, .hush-fan--them").first().waitFor();
      continue;
    }
    await tapAt(who, ready);
    plays += 1;
    if (shots && plays === 1) {
      await wait(1100);
      await Promise.all([shot(her, `${shots}-played`), shot(him, `${shots}-played`)]);
    }
    await wait(1000);
  }
  return "stuck";
}

async function hush() {
  const her = await phone("kiriya");
  const him = await phone("admin");
  await clear(her, "hush");
  await api(him, "/me/duo/here", { game: null });
  await open(her, "hush");
  await wait(500);
  await shot(her, "hush-01-lobby");
  await her.page.locator(".duo-button--big").click();
  await her.page.locator(".live-wait").waitFor();
  await wait(600);
  await shot(her, "hush-02-waiting");
  await open(him, "hush");
  await readyBoth(her, him, { shots: "hush-03" });
  await her.page.locator(".hush-moment--shh").waitFor({ timeout: 10000 });
  await wait(450);
  await Promise.all([shot(her, "hush-04-shh"), shot(him, "hush-04-shh")]);
  // Level 1, perfectly.
  log("level 1:", await playLevel(her, him, { shots: "hush-05" }));
  await her.page.locator(".hush-moment--clear").waitFor({ timeout: 10000 });
  await wait(700);
  await Promise.all([shot(her, "hush-06-clear"), shot(him, "hush-06-clear")]);
  // Level 2: the higher card goes first once (a heart drifts away).
  await readyBoth(her, him);
  const missWatch = Promise.all([her.page.locator(".hush-moment--miss").waitFor({ timeout: 30000 }), him.page.locator(".hush-moment--miss").waitFor({ timeout: 30000 })]).then(async () => {
    await wait(900);
    await Promise.all([shot(her, "hush-07-miss"), shot(him, "hush-07-miss")]);
  });
  log("level 2:", await playLevel(her, him, { wrongFirst: true }));
  await missWatch;
  // Level 3 (a heart comes back), then on to the end, with a pause at level 4.
  for (let n = 3; n <= 8; n += 1) {
    await readyBoth(her, him);
    if (n === 4) {
      await wait(1700);
      await Promise.all([shot(her, "hush-08-level4"), shot(him, "hush-08-level4")]);
    }
    const outcome = await playLevel(her, him, { pauseAt: n === 4 ? 2 : -1 });
    log(`level ${n}:`, outcome);
    if (n === 3) {
      await her.page.locator(".hush-moment--clear").waitFor({ timeout: 10000 }).catch(() => null);
      await wait(900);
      await shot(her, "hush-08-bonus");
    }
    if (outcome === "end") break;
  }
  await her.page.locator(".hush--end").waitFor({ timeout: 20000 });
  await him.page.locator(".hush--end").waitFor({ timeout: 20000 });
  await wait(1500);
  await Promise.all([shot(her, "hush-10-won"), shot(him, "hush-10-won")]);
  // A quick loss: always the higher card first.
  await her.page.locator(".duo-strip .duo-button").click();
  for (let n = 1; n <= 4; n += 1) {
    await readyBoth(her, him);
    const outcome = await playLevel(her, him, { wrongFirst: true });
    log(`loss run level ${n}:`, outcome);
    if (outcome === "end") break;
  }
  await her.page.locator(".hush--end").waitFor({ timeout: 20000 });
  await wait(1200);
  await Promise.all([shot(her, "hush-11-lost"), shot(him, "hush-11-lost")]);
  await her.page.locator(".duo-menu-button").click();
  await wait(300);
  await shot(her, "hush-12-menu");
}

try {
  if (scenario === "race") await race();
  else if (scenario === "trial") await trial();
  else if (scenario === "hush") await hush();
  else throw new Error(`unknown scenario ${scenario}`);
} catch (error) {
  errors.push(`run: ${error.stack ?? error.message}`);
} finally {
  await browser.close();
}
if (errors.length) {
  console.log("ERRORS:\n" + errors.join("\n"));
  process.exitCode = 1;
} else log("ok, screenshots in", OUT);
