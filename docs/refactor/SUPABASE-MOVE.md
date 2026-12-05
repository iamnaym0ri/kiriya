# Moving the database from Neon to Supabase (2026-12-05)

**Why.** On 2026-12-05 production's database stopped answering at about 11:27 UTC. The app, chat,
games and the events worker all failed. Neon's free plan meters compute time (100 CU-hours a month
per project, then the compute is suspended until the next billing period or an upgrade). The events
worker wakes the database every minute, so it barely sleeps. Supabase's free plan has no compute
meter: it's a small always-on server, limited to 500 MB of data and 5 GB of traffic a month, and paused
only after a week with no activity. Josh chose to move.

**What changed in the code** (no behaviour change until the address changes):

- `server/db/client.js`: a Neon address (`*.neon.tech`) still uses Neon's HTTP driver. Any other
  address uses `postgres` (postgres-js) with these settings:
  - `prepare: false`, because Supabase's transaction pooler can't keep prepared statements;
  - one connection per serverless instance on Vercel, four on the worker;
  - SSL required;
  - 10 s connect and 20 s idle timeouts.
- `scripts/migrate.mjs` (run by `vercel-build`):
  - It migrates over `DATABASE_MIGRATE_URL` when set (the session pooler), otherwise over
    `DATABASE_URL`.
  - On Supabase it then switches row level security on for any table that lacks it. Supabase serves
    public tables through its own web API otherwise. RLS doesn't apply to the tables' owner, which is
    how the app connects.
- `scripts/move-db.mjs` reads `~/.kiriya-db-move.env` (`FROM_URL=`, `TO_URL=`) and never prints them.
  It does this, in order:
  - migrates the target;
  - refuses if the target already has data;
  - copies every table in JSON batches (exact types, works through any pooler), parents before
    children;
  - moves serial counters past the copied ids;
  - switches RLS on (on Supabase);
  - checks every table's row count matches.

  `--dry` only lists the counts.
- Rehearsed end to end on two local Postgres servers (PGlite over TCP):
  - **The move:** 48 tables, all counts equal, with jsonb, emoji, quotes, backslashes and tabs,
    timestamps, serial ids and the one foreign key intact. A second move refused.
  - **The API on the new driver:** sign-in, public profile, chat send and read, a game started and
    played, game presence and pulse, play state, quizzes, home, events, memories and notes all
    passed.
  - **The worker:** one events-worker tick, all 11 steps, no errors.
  - **Tests:** the suites that touch the database pass (PGlite path unchanged).

## Steps

1. **Supabase project:** supabase.com → New project, name `kiriya`, region **Southeast Asia
   (Singapore)**, a strong database password (keep it in a password manager).
2. **Turn off Supabase's Data API:** Project Settings → Data API → disable. The app never uses it, and
   RLS already locks it; this is the second lock.
3. **Connection strings:** in the Supabase project, Connect → URI:
   - **Transaction pooler** (port 6543): the app's `DATABASE_URL`.
   - **Session pooler** (port 5432): migrations (`DATABASE_MIGRATE_URL`) and the copy (`TO_URL`).
   - Don't use the direct `db.<ref>.supabase.co` address. It's IPv6-only, and Vercel and Railway
     may not reach it.
4. **Neon must be awake** for the copy (a few minutes): either its billing period has reset, or
   upgrade it briefly. Neon console → Connect → **Connection pooling off** → that string is `FROM_URL`.
5. **On this Mac,** create `~/.kiriya-db-move.env` (never in the repo, never in chat):
   ```
   FROM_URL=<Neon, pooling off>
   TO_URL=<Supabase session pooler, port 5432>
   ```
6. **Copy:** first `node scripts/move-db.mjs --dry`, then `node scripts/move-db.mjs`. It must end with
   "✓ all N tables match".
7. **Vercel** (kiriya project → Settings → Environment Variables, Production):
   - `DATABASE_URL` = Supabase transaction pooler (6543). It takes precedence over the Neon
     integration's `kData_DATABASE_URL`, which can stay for now as the way back.
   - `DATABASE_MIGRATE_URL` = Supabase session pooler (5432).
8. **Railway** (kiriya worker → Variables): `DATABASE_URL` = Supabase transaction pooler (6543).
   Railway redeploys the worker by itself.
9. **Deploy** (Josh's go): push `main`. Vercel's build migrates Supabase (already up to date), then
   goes live. Then sign the bundle.
10. **Check:**
    - `/api/public/profile` → 200;
    - the worker's `/health` → `ok` with a recent `lastTickAt`;
    - the app: chat history is there, a new message sends, a game opens.
11. **After a few good days:** remove the Neon integration from Vercel, downgrade or delete the Neon
    project, and delete `~/.kiriya-db-move.env`.

**Way back** (if Supabase misbehaves): delete `DATABASE_URL` and `DATABASE_MIGRATE_URL` in Vercel
(the Neon integration's `kData_DATABASE_URL` takes over again), set Railway's `DATABASE_URL` back to
Neon, and redeploy. Anything written to Supabase in the meantime would need copying back with
`move-db.mjs` (FROM/TO swapped, `--force`).
