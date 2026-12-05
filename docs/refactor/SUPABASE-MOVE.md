# Moving the database from Neon to Supabase (2026-12-05)

**Why.** On 2026-12-05 production's database stopped answering at about 11:27 UTC, and the app,
chat, games and the events worker all failed with it. Neon's free plan meters compute time (100
CU-hours a month per project; then the compute is suspended until the next billing period or an
upgrade). The events worker wakes the database every minute, so it barely sleeps. Supabase's free
plan has no compute meter: it's a small always-on server, limited to 500 MB of data and 5 GB of
traffic a month, and paused only after a week with no activity. Josh chose to move.

## How the switch works

- **`server/db/primary.js`** holds one line, `PRIMARY_DATABASE = "neon"` or `"supabase"`. The app,
  the build's checks and migrations, and the events worker all follow it.
- **Neon** keeps its variables: `DATABASE_URL`, or the integration's `kData_DATABASE_URL`.
- **Supabase** has its own, set up ahead of time. While the line says `neon`, they change nothing:
  - `SUPABASE_DATABASE_URL`: the transaction pooler, port 6543. Used by the app and the worker.
  - `SUPABASE_MIGRATE_URL`: the session pooler, port 5432. Used by migrations during the build.
- **Which driver:**
  - A Neon address (`*.neon.tech`) uses Neon's HTTP driver.
  - Anything else uses `postgres` (postgres-js) with `prepare: false` (the transaction pooler can't
    keep prepared statements), one connection per Vercel instance and four on the worker, SSL, and a
    10 s connect / 20 s idle limit.
- **Safe failures.** If the address the line points at isn't set:
  - the Vercel build stops at the configuration check, so the deployment already live keeps serving;
  - the worker refuses to start, so Railway keeps the previous worker running.

  Neither ever falls back to a local database.
- **Row level security** is switched on for every Supabase table (by the preparation, the copy and
  every migration). Supabase would otherwise serve the tables through its own web API. The app
  connects as the tables' owner, which RLS doesn't apply to.

## Scripts

They read `~/.kiriya-db-move.env` (`TO_URL=` Supabase session pooler, `FROM_URL=` Neon with pooling
off) and never print either address.

- **`node scripts/db-check.mjs [--prepare]`** checks both ends:
  - Supabase: reachable, migrations, RLS, still empty.
  - Neon: reachable, or what Neon says (e.g. its compute quota); also whether it's read-only.

  `--prepare` builds Supabase's tables with production's migrations. The last line is always what's
  left.
- **`node scripts/relocate.mjs`** is the last step:
  1. db-check `--prepare`;
  2. makes Neon read-only, so nothing the app writes there afterwards can go missing (such a write
     fails instead);
  3. copies every table (in JSON batches: exact types, works through the pooler), parents before
     children, then moves the serial counters on;
  4. checks every table's row count;
  5. flips `primary.js` to `supabase` and commits it on the Mac.

  If any step fails, Neon is made writable again and nothing switches.
- **`node scripts/move-db.mjs`** is the copy alone. Options: `--dry`, `--freeze`, and `--unfreeze`
  (makes Neon writable again).

**Rehearsed** on local Postgres servers, in a throwaway checkout (18 checks):
- the setup ahead changes nothing, and only Neon is left;
- relocate copies all 48 tables, flips and commits, and leaves Neon read-only; a second run stops;
- after the flip, the build and the worker refuse to start without the Supabase variables, and
  migrate Supabase when they're set;
- the API on Supabase passes 17 of 17 checks, with the old messages there and new ones written to
  Supabase;
- the serial ids continue past the copied ones;
- `--unfreeze` works;
- a copy that fails halfway leaves Neon writable and the switch unflipped.

## Set up ahead (no effect on production)

1. **Create the project:** supabase.com → New project, name `kiriya`, region **Southeast Asia
   (Singapore)**, a strong database password (keep it in a password manager).
2. **Turn off the Data API:** Project Settings → Data API → off. The app never uses it, and RLS
   already locks it; this is the second lock.
3. **Get the addresses:** in Supabase, Connect → the **Transaction pooler** URI (port 6543) and the
   **Session pooler** URI (port 5432), with the password filled in. Don't use the direct
   `db.<ref>.supabase.co` address: it's IPv6-only, and Vercel and Railway may not reach it.
4. **Vercel:** kiriya → Settings → Environment Variables, Production:
   - `SUPABASE_DATABASE_URL` = transaction pooler (6543);
   - `SUPABASE_MIGRATE_URL` = session pooler (5432).
5. **Railway:** the worker → Variables: `SUPABASE_DATABASE_URL` = transaction pooler (6543).
6. **On the Mac:** `~/.kiriya-db-move.env` with `TO_URL=<session pooler, 5432>` (never in the repo
   or chat). Then run `node scripts/db-check.mjs --prepare`. It should end with only Neon left.

## The last step (when Neon is reachable: its billing period resets, or a brief upgrade)

7. **Add Neon's address:** add `FROM_URL=<Neon → Connect → pooling off>` to the file. Running
   `node scripts/db-check.mjs` should then say "ready".
8. **Copy and flip:** `node scripts/relocate.mjs`.
9. **Deploy (Josh's go):** push `main`. Vercel builds on Supabase and Railway redeploys the worker
   on Supabase. Then sign the app bundle.
10. **Check:**
    - `/api/public/profile` → 200;
    - the worker's `/health` shows the new version and a recent `lastTickAt`;
    - the app: chat history is there, a new message sends, a game opens.
11. **After a few good days:** remove the Neon integration from Vercel, downgrade or delete the
    Neon project, and delete `~/.kiriya-db-move.env`.

**Way back:**
- Set `primary.js` back to `neon`, run `node scripts/move-db.mjs --unfreeze`, and push.
- Anything written to Supabase in the meantime stays there and would have to be merged back into
  Neon by hand.
