// Is everything ready for the move to Supabase (docs/refactor/SUPABASE-MOVE.md)?
//   node scripts/db-check.mjs [--env <file>] [--prepare]
// Reads ~/.kiriya-db-move.env (TO_URL = Supabase session pooler, FROM_URL = Neon with pooling off)
// and never prints either. Checks Supabase: reachable, migrations, row level security, still empty.
// With --prepare it builds the tables there (the same migrations as production, RLS on). Checks Neon:
// reachable, and if not, what Neon says (e.g. its compute quota). Ends with one line: what's left.
import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { migrationsFolder } from "../server/db/client.js";

const args = process.argv.slice(2);
const envFile = args.includes("--env") ? args[args.indexOf("--env") + 1] : `${homedir()}/.kiriya-db-move.env`;
let vars = {};
try {
  vars = Object.fromEntries(
    readFileSync(envFile, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
  );
} catch {
  console.log(`✗ ${envFile} isn't there yet: create it with TO_URL= (Supabase session pooler) and FROM_URL= (Neon, pooling off).`);
  process.exit(1);
}
const clean = (message) => String(message ?? "").replace(/postgres(ql)?:\/\/\S+/g, "postgres://…").slice(0, 240);
const local = (url) => /^(localhost|127\.0\.0\.1)$/.test(new URL(url).hostname);
const open = (url) => postgres(url, { max: 1, prepare: false, ssl: local(url) ? false : "require", connect_timeout: 12, onnotice: () => {} });
const expected = (await readdir(migrationsFolder)).filter((f) => f.endsWith(".sql")).length;
const left = [];

// ---- Supabase ----
if (!vars.TO_URL) {
  console.log("✗ Supabase: TO_URL is missing from the file");
  left.push("add TO_URL");
} else {
  const url = new URL(vars.TO_URL);
  if (url.port === "6543") console.log("! Supabase: TO_URL is the transaction pooler (6543); use the session pooler (5432) for the move");
  const to = open(vars.TO_URL);
  try {
    const [{ version }] = await to`select version()`;
    console.log(`✓ Supabase reachable (${version.split(" ").slice(0, 2).join(" ")}, ${url.hostname.replace(/^[^.]+/, "…")})`);
    if (args.includes("--prepare")) {
      await migrate(drizzle({ client: to }), { migrationsFolder });
      const unlocked = await to`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`;
      for (const { tablename } of unlocked) await to.unsafe(`alter table "${tablename.replace(/"/g, '""')}" enable row level security`);
      console.log("✓ Supabase prepared: migrations applied, row level security on");
    }
    const applied = await to`select count(*)::int as n from drizzle.__drizzle_migrations`.then((r) => r[0].n).catch(() => 0);
    const tables = await to`select tablename, rowsecurity from pg_tables where schemaname = 'public'`;
    const unlockedNow = tables.filter((t) => !t.rowsecurity).length;
    let rows = 0;
    for (const { tablename } of tables) rows += Number((await to.unsafe(`select count(*)::bigint as n from "${tablename.replace(/"/g, '""')}"`))[0].n);
    console.log(`${applied >= expected ? "✓" : "✗"} Supabase migrations: ${applied} of ${expected}`);
    console.log(`${tables.length && !unlockedNow ? "✓" : "✗"} Supabase tables: ${tables.length}, row level security on ${tables.length - unlockedNow} of them`);
    console.log(`${rows === 0 ? "✓" : "!"} Supabase data: ${rows === 0 ? "empty, ready to receive" : `${rows} rows already there (the move refuses to copy over data)`}`);
    if (applied < expected || unlockedNow || !tables.length) left.push("prepare Supabase (node scripts/db-check.mjs --prepare)");
    if (rows) left.push("Supabase already has rows: look before moving");
  } catch (error) {
    console.log(`✗ Supabase: ${error.code ? `${error.code} ` : ""}${clean(error.message)}`);
    left.push("fix the Supabase connection");
  } finally {
    await to.end({ timeout: 5 });
  }
}

// ---- Neon ----
if (!vars.FROM_URL) {
  console.log("… Neon: FROM_URL not in the file yet");
  left.push("add FROM_URL (Neon, pooling off)");
} else {
  const from = open(vars.FROM_URL);
  try {
    const [{ n }] = await from`select count(*)::int as n from information_schema.tables where table_schema = 'public'`;
    const [{ messages }] = await from`select count(*)::int as messages from chat_messages`;
    const [{ frozen }] = await from`
      select coalesce(bool_or(c = 'default_transaction_read_only=on'), false) as frozen
      from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase, unnest(s.setconfig) c
      where d.datname = current_database() and s.setrole = 0`;
    console.log(`✓ Neon reachable: ${n} tables, ${messages} chat messages to bring over${frozen ? " (read-only: a move already started; node scripts/move-db.mjs --unfreeze undoes it)" : ""}`);
  } catch (error) {
    // Neon says why it won't open (its compute quota, a suspended endpoint…): worth reading.
    console.log(`✗ Neon not reachable: ${error.code ? `${error.code} ` : ""}${clean(error.message)}`);
    left.push("Neon awake (its billing period resets, or a brief upgrade)");
  } finally {
    await from.end({ timeout: 5 });
  }
}

console.log(left.length ? `\nleft: ${left.join(" · ")}` : "\n✓ ready: only the data copy is left (node scripts/relocate.mjs)");
process.exit(left.length ? 1 : 0);
