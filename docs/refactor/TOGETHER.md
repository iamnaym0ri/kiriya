# Play together: two-player games (Josh, 2026-11-30)

Josh: *"create a few games, namely 10 games we can play together, a whole new section in games for 2
player games… competitive and fun ones, fun ones, and team effort ones."*

A new section in the play tab, **play together**, sits above the single-player shelves. It has three
rows: **head to head** (competitive), **just for fun**, and **team us** (co-op). The coordinator built
the engine and the reference game (four in a row). Four agents build the other nine.

## Why these ten (research, 2026-11-30)

Sources: the coordinator's research agent plus the coordinator's own research. Full report:
`~/.cache/kiriya-agents/together-research.md`.

- **Co-op dominates.** Long-distance couples mostly play co-operatively (85.9% of sessions in a
  13-couple diary study, arXiv 2505.09509). Competition works when it's light, short and luck or
  speed evens out skill. Six of the ten have a shared score or no score at all.
- **Two tempos.** Different time zones mean every game must work **async**: play your turn, they get
  a push, they play theirs. "Both here now" makes it a date. Where it fits, the game should be more
  fun live (strokes appear as they draw, the dial moves as they drag).
- **Obligation kills.** Draw Something lost players to burnout and dropped games. So: gentle pushes,
  at most one per 90 s, a nudge at most every 10 min, and no punishing streak loss. The server keeps
  every match resumable.
- **The reveal is the laugh.** Replays, unfolding, the dial landing, side-by-side found words. Make
  each reveal a moment, with a one-tap "again ♡".
- **Avoid voice-only and blame-heavy designs.** Prefer one clue or no words, short rounds, and soft
  fail states.
- **Originals in a genre.** No trademarked names, art or branding (not "Battleship", "Codenames",
  "The Mind", "Wavelength", "Boggle", "Spot It", "Draw Something" or "Pictionary"), and no copied
  card text or prompt lists. Write our own lists.

| id | title | row | mode | builder |
|---|---|---|---|---|
| `four-in-a-row` | four in a row | head to head | turns | coordinator (reference) |
| `letter-garden` | letter garden | head to head | async rounds | words |
| `paper-boats` | paper boats | head to head | turns | tables |
| `one-in-common` | one in common | head to head | live race / async time trial | live |
| `doodle-post` | doodle post | just for fun | turns (live bonus) | draw |
| `folded-monsters` | folded monsters | just for fun | turns | draw |
| `somewhere-between` | somewhere between | just for fun | turns (live bonus) | tables |
| `whisper-grid` | whisper grid | team us | turns | words |
| `hush` | hush | team us | live | live |
| `meet-in-the-middle` | meet in the middle | team us | async rounds (live bonus) | tables |

## The engine (built; don't change it without asking the coordinator)

**Server: `server/lib/duo.js`, routes `server/routes/duo.js` at `/api/me/duo`, table `duo_matches`
(migration 0014).**

- The server is the referee. One live match per game. A finished match stays shown for a week, so
  the result and "again ♡" stay on screen.
- Turns alternate between matches: whoever didn't go first last time goes first.
- Scores and streaks are tallied from finished matches.
- Notifications:
  - "wants to play" when a match starts.
  - "your turn" when it *becomes* someone's turn and they aren't looking at that game (at most one
    per person per match per 90 s).
  - The result when a match ends.
  - A nudge at most every 10 min.
- Ably channel `kiriya-josh-duo` carries "changed" events, presence, and quick signals between the
  phones. Without Ably (local dev), the open game polls every 2.5 s, so everything works locally,
  just slower.

**Rules: `shared/duo/<id>.js`** (a placeholder is already there and listed in `shared/duo/index.js`;
replace the placeholder and never touch index.js). It's a plain module the server runs and the
game's screen may import:

```js
import { illegal, other, plainView, shuffled, pick, randomInt } from "./kit.js";
export default {
  id: "paper-boats", kind: "versus" | "fun" | "team", title: "paper boats",
  concurrent: false,   // true: both act on their own corners at once (rounds); moves skip the version check
  best: "high",        // co-op "best" is the highest score; "low" when fewer is better
  setup({ first, starter, rng, now, options, previous }) { return state },  // `first` moves first; rng() is [0,1); previous = { first, state, result } of the last finished match (or null)
  turn(state) { return "kiriya" | "admin" | "both" | null | [roles still to act] },
  nextFirst?(state, row) { return "kiriya" | "admin" },  // optional: who starts the next match (default: turns alternate)
  move(state, { role, move, rng, now }) {           // throw illegal("short kind words") to refuse
    return { state, done?: { winner: "kiriya"|"admin"|"draw"|null, won?: bool, score?: number, ...anything } };
  },
  view(state, role, { done }) { return what this role may see },  // default plainView: drops state.secret, gives state.private[role] as `mine`
  end?(state, { role }) { return { score } },       // optional: score a co-op match stopped early
  notify?({ state, by, to, names, what, done }) { return { title, body } | null | undefined }, // custom push text; null = no push
};
```

- **Secrets** (their ships, the hidden word, the target on the dial) live in `state.secret` or
  `state.private[role]`. `view()` must never leak them before `done`. Reveal everything when
  `done` is true.
- A **versus** result has `winner`. A **team or fun** result has `won` (true/false) and/or `score`.
- Keep state small. It's jsonb rewritten on every move, so under about 100 KB. Drawings must be
  compact: quantised points, a few KB per stroke set.
- Randomness only through `rng` (tests inject a seeded one).

**Screen: `src/world/play/together/games/<id>/`** (registry `src/world/play/together/registry.js`
finds it by folder):

```js
// index.js
export default {
  id, kind, mode: "turns" | "live" | "rounds", order, title, blurb, Icon,
  how: ["2–4 short lines shown in the lobby and the ⋯ menu"],
  options: [{ id: "size", label: "pond", choices: [{ value: 8, label: "small" }, …], default: 8 }], // optional, picked in the lobby
  status: (duo) => "a custom line for the bottom strip" | null,   // optional
  load: () => import("./Game.jsx"),
  credit: "…",
};
```

`Game.jsx` gets `({ duo })` from `useDuo` (`src/world/play/together/useDuo.js`; read its comment):

- **State:** `view`, `me`, `them`, `names`, `myTurn`, `theirTurn`, `active`, `done`, `result`,
  `stats`, `here` (the other one has this game open now), `pending`.
- **Actions:**
  - `move(m, { quiet })` returns the new match, or null if refused; the frame shows why unless
    `quiet`.
  - `showError(text)`.
  - `signal(kind, data)` plus `useDuoSignal(duo, kind, fn)` for quick unsaved live signals (only
    over Ably; never needed for correctness).

The frame (`DuoStage.jsx`) already draws:

- the sheet bar with the ⋯ menu (how to play, give up / end the round);
- the two players on top (score, a glowing ring on whoever's turn it is, a green "here" dot);
- the lobby before the first match (icon, title, `how`, `options`, start button);
- the bottom strip (your turn / their turn + nudge / the result + "again ♡").

**Frame round 3 (after two QC rounds and a UX review, 2026-12-01):**
- **The headline.** A big hand-font line above the board says whose turn it is, or how it ended:
  "your turn ♡", "Josh's thinking… (˘･_･˘)", "you won! (ﾉ◕ヮ◕)ﾉ*:・ﾟ✧". `card.status(duo)` now
  feeds this line (keep it short, about 26 characters). Set `card.headline: false` only if your
  board truly needs the space.
- **The strip** at the bottom now carries the secondary bits: "● Josh is here", "Josh gets a ping ♡"
  plus the nudge, the score line and "again ♡".
- **Errors** float as a toast over the board, so the strip stays put.
- **Holding the finish.** With `card.holdsReveal: true`, the result waits until your last move has
  landed: call `duo.reveal(originXY?)` when it has. The frame then pops the result, taps the
  winner's phone (`success`), and sends a burst of hearts/stars from `originXY` (screen coordinates,
  defaulting to the board's middle). Until then `duo.revealed` is false. Without `holdsReveal`, the
  result shows at once. A match that was already over when it opened shows quietly.
- **Avatars.** Her heart and his star are drawn by `Mark` (exported from `DuoStage.jsx`); reuse it
  for "whose" in your game.
- **Your own words.**
  - `card.result(duo)` replaces the end headline ("meet “sir wobbles” ♡", "3 ♡ together · 2 doodles").
  - `card.chip(stats)` sets the tile's label once played ("3 monsters ♡").
  - `card.again(duo)` passes options to "again ♡".
  - `card.note(duo)` sets the strip's quiet line on your turn (a tip instead of "no rush ♡").
  - `card.againLine(duo)` sets the strip's line after a live game ends (default "one more? ♡";
    live games never say who goes first).
  - `card.hideStrip(duo)` → true hides the bottom strip (a live race needing every pixel).
  - `duo.say(text)` takes the headline for a moment (a cheer, "unfolding… ✨"). `duo.say(null)`
    gives it back. It resets on every new match.
  - `card.revealWithin` (ms) changes the reveal safety timer.
- **Typing.** While an input or textarea in the board has focus, the bottom strip hides, so the keyboard has room.
- **Live games.** These tools are for games played with both of you there:
  - `presence: true` in the rules gives `move()` and `end()` a `presence` argument:
    - `presence.kiriya` / `presence.admin` is that player's heartbeat in this game (null once they
      step away). `isHere(presence, role, now)` (20 s) decides whether to pause or refuse live taps,
      and should check both players.
    - `presence.seen` is the last time each was in this game at all, across stepping away.
      `isGone(presence, role, now)` (30 s) is the fair test for "they've really left", for early
      ends. A glance at another app is not gone.
    - Phones beat every 8 s. Any read, pulse or move from a live game also refreshes the sender
      when their last beat is more than 4 s old, and a phone beats at once when it comes back online.
  - `duo.serverNow()` is the server's clock as this phone estimates it. It's learned from every
    answer (reads, heartbeats, moves and refusals carry `serverNow`), keeping the shortest round trip.
  - `duo.pulse()` is a cheap "anything new?" (`GET /me/duo/games/:game/pulse`). It never stacks up
    on a slow network and fetches the whole game only when the version moved. Use it for quicker
    polling during live moments, never `retry()`.
- **Safety net.** A board that throws is caught by `GameGuard`: "something went wobbly on this board
  ♡" with "try again". It also clears `kiriya-duo-draft:*` and `kiriya-duo:<game>:*` from
  localStorage, so keep anything a game saves on the phone under those prefixes.
- **Waiting.** `.duo[data-waiting]` is set while it's the other one's turn; let the board rest a
  little, like four in a row's `saturate(.82)` and `opacity(.9)`.
- **The play tab** shows "your move ♡" at its very top, and a pink dot on the tab instead of a number.
- **Signals.** The latest value wins (about 10 a second), so each signal should carry the whole
  state it describes, such as the full stroke so far, not single points.

**Your game draws only its board, in `.duo__board`** (fill it: `height: 100%`, size with container
units like four in a row does). Don't add your own back button, player bar, lobby or again button.
If the reveal needs a bigger moment (a results screen, an unfold), draw it in the board area while
`duo.done`.

**Colours:** `[data-owner="kiriya"|"admin"]` gives `--owner`, `--owner-soft` and `--owner-ink`. She
is pink (`#ec5f95`) and he is lilac blue (`#6f74d8`) on both phones. Use the theme tokens
(`--theme-ink`, `--theme-muted`, `--theme-accent`, `--theme-paper`, `--theme-line`, `--theme-soft`)
and the fonts `--font-hand` (titles, big words) and `--font-ui`.

**Look and voice:**

- Soft pastel, rounded, cute, like the rest of the app.
- Lowercase copy, gentle, with a ♡ or a kaomoji now and then. Never mean in defeat.
- Icons are original flat SVGs in a 64×64 viewBox, like the shelves' tiles.
- Portrait iPhone first: 375 pt and 390 pt wide. Every tap target is at least 44 pt.
- Haptics come from `haptic("light" | "medium" | "success" | "warning")` in `src/lib/native.js`.
- Respect `prefers-reduced-motion`.

**Reference game:**

- rules: `shared/duo/four-in-a-row.js`
- screen: `src/world/play/together/games/four-in-a-row/`
- engine tests: `scripts/test-duo.mjs`

## The nine games (the coordinator's design; agents refine, and must report anything they change)

### letter garden (words agent): head to head, async rounds, `concurrent: true`

- **Board.** One shared 4×4 letter grid; an option sets 4×4 "cosy" or 5×5 "big". Use our own
  weighted letter distribution, not the classic dice.
  - Regenerate until a solver finds at least 40 words on 4×4 (60 on 5×5).
  - Always place "qu" as one tile.
  - Leave no offensive words findable as a highlight. Filter against LDNOOBW (CC BY 4.0, credit it)
    if you use it.
- **Playing.** Each player plays their own 80-second round whenever they like.
  - A `begin` move stamps the server time.
  - Trace words by swiping through neighbouring tiles (8 directions, no tile twice), 3+ letters.
  - Words are checked against ENABLE (public domain; `src/world/play/games/brain/secret-word/`
    already credits dolph/dictionary). Use one lazily loaded word list for the screen and the same
    list on the server.
  - Submit words as found or at time-up, and flush on visibility change.
  - The server rejects words after `begin + 80 s + 5 s` grace and words not on the board.
- **Score.** Length based: 3→1, 4→2, 5→4, 6→6, 7→9, 8+→12. Words both found score for both (be
  kind).
- **Reveal** when both are done:
  - side-by-side lists;
  - the words only one of you found, highlighted;
  - each player's longest word;
  - "the garden had N words" with a few of the best you both missed.
  - The winner is the higher score; equal is a draw.
- **Notification** when the first player finishes: "Kiriya played her garden: 14 words. your turn ♡".
- **Feel.** Tiles are little flower plots and a found word blooms. Before your round the other
  player's score stays hidden; only "Josh has played" shows.

### whisper grid (words agent): team us, turns

- **Board.** A 5×5 grid of short, concrete, cute nouns, from an original list of about 400.
- **Keys.** Each of you sees your own key over the same grid:
  - 8 **blooms** (words your partner must find);
  - 2 **thorns** (lose at once);
  - the rest neutral.
  - Keys overlap a little: a word can be a bloom on both sides, or a bloom on one and a thorn on the
    other. Tune so there are about 13 unique blooms and the game feels fair.
- **Giving a clue.** The clue-giver types one word plus a number. The clue word can't be on the
  board or contain a board word.
- **Guessing.** The partner taps words:
  - a bloom from the giver's key: keep going;
  - neutral: the turn ends and it costs a petal;
  - a thorn: you both lose.
- **Turns and petals.** Roles swap every turn; there are 10 petals (turns).
- **End.** Win when all blooms on both keys are found. Lose on a thorn or no petals left. Score = petals left.
- **Reveal** both keys at the end.
- **Note.** Async is the main way to play: the clue is a little message they wake up to.

### paper boats (tables agent): head to head, turns

- **Placing.** An 8×8 pond with boats of lengths 4, 3, 3, 2 and 2 (tune).
  - Both place boats at once (turn `both`): drag to move, tap to turn, "shuffle" for a random fleet,
    then "ready".
  - The `first` player then shoots first.
- **Shooting.** One pebble per turn (async friendly). The pebble reports a splash, a hit, or "sunk"
  (that boat is shown).
- **End.** Sink all their boats to win. The reveal shows the rest of their fleet.
- **Feel.** Lily pads, ripples, a little splash, a paper boat folding down with bubbles.
- **Notification** after their shot: "Josh hit your boat! your turn ♡".

### somewhere between (tables agent): just for fun, turns, shared score

- **Each round:**
  - A spectrum card with two opposites ("cosy ↔ chaotic", "underrated ↔ overrated", "smells nice ↔
    smells weird"). Write about 150 original pairs, cute and couple-ish.
  - A secret target 0–100.
  - The clue-giver sees the target zone: bullseye 4, near 3, outer 2. They type a short clue (max
    about 40 characters).
  - The partner drags a dial and locks it in.
  - Reveal: the dial swings to the target and the points pop.
- **Match.** 6 rounds, alternating clue-giver. Score out of 24 is the shared result; `won` = 12 or
  more.
- **Live bonus.** While both are here, `signal` the guesser's dial so the clue-giver watches them
  hesitate (that's the laugh).
- **Stretch:** "add your own pair", stored in the match state only.

### meet in the middle (tables agent): team us, async rounds, `concurrent: true`, `best: "low"`

- **Round 1.** Both secretly type any word.
- **Then.** Reveal both. Each types a word that connects the last two. Reveal. Repeat until you type
  the same word.
  - Matching is case-, space- and simple-plural-insensitive.
  - A word can't repeat any earlier word in the chain.
- **Score** = rounds taken (fewer is better), with `won: true`. After 10 rounds it's "so close"
  (`won: false`). Either can end it.
- **Live bonus.** Show "Josh has picked" the moment they lock in, then a synchronised 3-2-1 reveal.
- **End.** Show the whole chain as a little path of word pairs meeting in the middle. That's the
  keepsake.

### doodle post (draw agent): just for fun, turns, `best: "high"`

- **Each turn:**
  - The drawer picks 1 of 3 words (easy/medium/hard; 1/2/3 points) from an original drawable list
    (about 300).
  - They draw with a deliberately small kit: 6 colours, an eraser, 2 brush sizes, undo. A shared
    small kit evens out skill.
  - The drawing is recorded as compact timed strokes.
- **Guessing.** The guesser watches it replay stroke by stroke at real speed (tap to skip), then
  guesses with a letter bank: scrambled letters plus blanks, Draw-Something-style but our own
  layout.
  - Right: both get the points, the streak grows, and roles swap.
  - "Give up" ends the match. Score = points (or streak; pick one and say why). `won` = score > 0.
- **Live bonus.** While both are here, stream strokes with `signal` so they watch it appear.
- **Reuse** what you can from `src/world/studio/DrawingCanvas.jsx` / `drawingTools.js`.

### folded monsters (draw agent): just for fun, turns

- **The fold.** A tall paper folded in three: head, body, legs. The starter draws the head.
  - The partner draws the body, seeing only the bottom edge of the head (a 10–12% strip with "join
    here" ticks).
  - The starter draws the legs the same way.
  - The starter alternates between matches.
- **Unfold.** A paper-unfold animation reveals the whole creature. Each of you can give it a name
  (shown together).
- **End.** `done` after the unfold. `won: true`; no score.
- **Keepsake.** A "monster book": the last 20 creatures from the history route
  (`GET /me/duo/games/folded-monsters/history`), shown when the board is idle or after the reveal.
- **Kit.** The same small drawing kit as doodle post: share the code between your two games.

### one in common (live agent): head to head

- **Deck.** A 57-card deck where any two cards share exactly one symbol (a projective plane of order
  7, 8 symbols per card). Generate it yourself; use 57 cute system emoji.
- **Option "race" (live, both here):**
  - Each player holds a card; there's a centre card.
  - Tap the one symbol your card shares with the centre. The first right tap (server order) takes
    the centre card, which becomes your new card. A wrong tap freezes you for 1 s.
  - 15 centre cards; most taken wins.
  - Moves are `{ round, symbol }`. A tap that lost the race comes back as a refusal: use
    `move(m, { quiet: true })` and show "too slow ♡".
- **Option "time trial" (async, `concurrent`):**
  - Each plays the same seeded 20-card run alone.
  - The server stamps begin and end.
  - Each mistake adds 2 s; the lower time wins.
- **Lobby.** The default is "race" when the other one is here, otherwise "time trial". The match
  needs both present to start a race.

### hush (live agent): team us, live, `concurrent: true`

- **Levels.** Level n deals each of you n numbers from 1–100. You see only yours.
- **Playing.** Play numbers so that all of them, across both hands, go down lowest first, without
  telling each other. A tap plays your own lowest card.
  - If someone holds a lower number than the one played, you lose a heart, and the lower cards are
    shown and discarded.
  - 3 hearts; earn one back after levels 3 and 6.
- **Win** level 8. Score = the highest level cleared.
- **Before each level.** Both press and hold "ready" to begin: a `ready` move; the level starts when
  both are ready. That's the hush moment.
- **Live only.**
  - The lobby says "best when you're both here". The game waits with "waiting for Josh to come in…"
    while `!duo.here`.
  - It pauses if one leaves. The server holds the true order, since `concurrent` serialises the
    plays.

## Agent rules (same as the renovation's, docs/refactor/RENOVATION.md "Testing without clashing")

- **Your worktree and port.** Work in `~/kiriya-wt/duo-<agent>` (branch `duo/<agent>`, made from
  `together`) on your own port. Never touch `~/kiriya` or another worktree. **Never `git stash`.**
  Commit on your branch as you go, with the session's Co-Authored-By lines. Never push. Never merge
  into `together` yourself.
- **Your files.** You own `shared/duo/<id>.js`, `src/world/play/together/games/<id>/` and
  `scripts/test-duo-<id>.mjs` for each of your games, plus a shared folder
  `src/world/play/together/games/_<agent>/` if your games share code.
  - If you need something in the engine, the frame or `kit.js`, ask the coordinator (a short note
    in your report, or make the smallest change and list it).
  - Credits for any word or prompt list go in `docs/redesign/ASSETS.md` (one row each).
- **Testing.**
  - Dev passphrases: `kiriya` and `admin`. Use two Playwright WebKit contexts (one each) on
    `http://localhost:<port>/world/play?app=1&duo=<id>`.
  - Wrap every browser run and full test suite in `~/.cache/kiriya-agents/slot.sh`.
  - Save screenshots in `~/kiriya-wt/duo-<agent>/.lab/` and look at them at 375 and 390 wide.
  - Write `node --test` tests for your rules: every move type, every refusal, secrets never in the
    other's view before `done`, a full game to the end. Add one run through the API, copying
    `scripts/test-duo.mjs`.
- **Node:** `export PATH=~/.cache/rora-audit-toolchain/node-v22.23.3-darwin-x64/bin:$PATH`.
- **Database.** Restart your dev server after the first run (the migration).
- **Report:**
  - what you built, and any changes to this design and why;
  - what you checked and how, with screenshot paths;
  - what's left or uncertain;
  - anything you changed outside your files.

## Status

- 2026-11-30: engine, section, frame and four in a row built on branch `together` (tests:
  `scripts/test-duo.mjs` 9/9). Four builders started.
- 2026-12-01: QC round 1 (24 findings) and round 2 (12 new) fixed, plus a UX review:
  - a headline;
  - a held, celebrated finish;
  - their last move replayed on open;
  - a "your move" card at the top of play;
  - avatars as heart/star;
  - a floating menu;
  - app-only pushes;
  - one invite per 10 min per game.

  `scripts/test-duo.mjs` 15/15.
- 2026-12-01/02: all ten games built by four builders, each through an independent logic review and
  an independent UX review, fixes, and re-checks. Then a final integration review (logic and UX)
  of all games together, and its fixes. Merged on `together` (76ccdb0):
  - 147 play-together tests pass;
  - full suite 739 pass (4 known events-API date failures);
  - the full build and leak check pass;
  - all ten games open cleanly on both phones.

  Migrations 0014 (`duo_matches`) and 0015 (`last_by`). No native change: an OTA update is enough.

