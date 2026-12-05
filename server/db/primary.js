// Which database production uses: "neon" (until the move) or "supabase" (2026-12-05: Neon's free
// compute meter switched the old one off). docs/refactor/SUPABASE-MOVE.md.
//
// Each has its own addresses in Vercel and Railway, set up ahead of time:
//   neon:     DATABASE_URL, or the Neon integration's kData_DATABASE_URL
//   supabase: SUPABASE_DATABASE_URL (transaction pooler, port 6543) for the app and the worker,
//             SUPABASE_MIGRATE_URL (session pooler, port 5432) for migrations during the build
// scripts/relocate.mjs copies the data and flips this line; pushing it is the switch-over.
export const PRIMARY_DATABASE = "supabase";
