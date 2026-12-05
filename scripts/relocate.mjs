// The last step of the move to Supabase (docs/refactor/SUPABASE-MOVE.md), in one go:
//   1. checks both ends (scripts/db-check.mjs --prepare): Supabase prepared and empty, Neon reachable;
//   2. makes Neon read-only, copies every row and checks every table matches (scripts/move-db.mjs
//      --freeze; if anything fails Neon is writable again and nothing was switched);
//   3. flips server/db/primary.js to "supabase" and commits it on this Mac.
// Pushing that commit is the switch-over (only on Josh's go): Vercel builds against Supabase
// (SUPABASE_MIGRATE_URL), the app and the worker then use SUPABASE_DATABASE_URL.
//   node scripts/relocate.mjs [--env <file>]
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const here = new URL("..", import.meta.url).pathname;
const pass = process.argv.slice(2);
const step = (label, script, extra = []) => {
  console.log(`\n— ${label}`);
  const run = spawnSync(process.execPath, [script, ...pass, ...extra], { cwd: here, stdio: "inherit" });
  if (run.status !== 0) {
    console.log(`\n✗ stopped at "${label}". Nothing was switched; production still uses Neon.`);
    process.exit(1);
  }
};

step("both ends ready?", "scripts/db-check.mjs", ["--prepare"]);
step("copying everything to Supabase", "scripts/move-db.mjs", ["--freeze"]);

const file = `${here}server/db/primary.js`;
const before = readFileSync(file, "utf8");
if (!before.includes('PRIMARY_DATABASE = "neon"')) {
  console.log('\n! server/db/primary.js already says something other than "neon": left as it is.');
} else {
  writeFileSync(file, before.replace('PRIMARY_DATABASE = "neon"', 'PRIMARY_DATABASE = "supabase"'));
  execFileSync("git", ["add", "server/db/primary.js"], { cwd: here });
  execFileSync("git", ["commit", "-qm", "Database: Supabase is primary (data relocated from Neon, every table checked)\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01LEMRYUynSdKEiqHSMgQoKk"], { cwd: here });
  console.log("\n✓ server/db/primary.js now says supabase (committed on this Mac, not pushed)");
}
console.log("\nNeon stays read-only until production runs on Supabase, so nothing written in between can go missing.");
console.log("next: push main to switch production over (Josh's go), then sign the bundle and check the app.");
