// Moves every row from one Postgres to another (Neon → Supabase, 2026-12-05), exactly:
//   1. migrates the target (all tables, same migrations as production);
//   2. refuses if the target already holds data (unless --force), so it can't double-copy;
//   3. copies each table in batches (JSON out, rebuilt by Postgres on the other side, so every type
//      comes across as-is), tables that others point at first;
//   4. moves serial counters past the copied ids;
//   5. checks every table's row count matches, and says so.
// With --freeze the source turns read-only just before the copy (and back if the copy fails), so
// nothing the live app writes there afterwards can be left behind: such a write fails instead.
// --unfreeze only makes the source writable again (the way back).
// Connection strings come from a local file that never enters the repo or the chat
// (default ~/.kiriya-db-move.env: FROM_URL=… and TO_URL=…), and are never printed.
//   node scripts/move-db.mjs [--env <file>] [--force] [--dry] [--freeze] [--unfreeze]
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import postgres from "postgres";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrationsFolder } from "../server/db/client.js";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const envFile = args.includes("--env") ? args[args.indexOf("--env") + 1] : `${homedir()}/.kiriya-db-move.env`;
const vars = Object.fromEntries(
  readFileSync(envFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const FROM = vars.FROM_URL;
const TO = vars.TO_URL;
if (!FROM || !TO) {
  console.error(`${envFile} needs FROM_URL= and TO_URL= (the old and the new database).`);
  process.exit(2);
}
if (FROM === TO) {
  console.error("FROM_URL and TO_URL are the same database.");
  process.exit(2);
}
const host = (url) => new URL(url).hostname.replace(/^[^.]+/, "…");
const ssl = (url) => (/localhost|127\.0\.0\.1/.test(new URL(url).hostname) ? false : "require");
const open = (url) => postgres(url, { max: 1, prepare: false, ssl: ssl(url), connect_timeout: 15, onnotice: () => {} });
const from = open(FROM);
const to = open(TO);
const say = (line) => console.log(line);

// Read-only by default for every new session on that database; sessions already open keep the old
// default, so they're ended (only the app's own role: it reconnects, read-only). The change itself
// runs in an explicitly read-write transaction so it can also be undone while frozen.
async function setFrozen(sql, on) {
  const [{ name }] = await sql`select current_database() as name`;
  await sql.begin("read write", (tx) => tx.unsafe(`alter database "${name.replace(/"/g, '""')}" ${on ? "set default_transaction_read_only = on" : "reset default_transaction_read_only"}`));
  if (on) await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and usename = current_user`.catch(() => {});
}
let frozen = false;

try {
  if (flag("--unfreeze")) {
    await setFrozen(from, false);
    say(`✓ ${host(FROM)} is writable again`);
    process.exit(0);
  }
  say(`from ${host(FROM)} → to ${host(TO)}`);
  // 1. Tables on the target.
  await migrate(drizzle({ client: to }), { migrationsFolder });
  say("✓ target migrated");

  // The source's tables, and which point at which (foreign keys).
  const tables = (await from`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`).map((r) => r.table_name);
  const links = await from`
    select tc.table_name as child, ccu.table_name as parent
    from information_schema.table_constraints tc
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
    where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'`;
  const order = [];
  const placed = new Set();
  const place = (table, seen = new Set()) => {
    if (placed.has(table) || seen.has(table)) return;
    seen.add(table);
    for (const link of links) if (link.child === table && link.parent !== table) place(link.parent, seen);
    placed.add(table);
    order.push(table);
  };
  tables.forEach((table) => place(table));
  const targetTables = new Set((await to`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`).map((r) => r.table_name));
  const missing = order.filter((table) => !targetTables.has(table));
  if (missing.length) throw new Error(`the target has no table for: ${missing.join(", ")} (are both on the same migrations?)`);

  // 2. Never copy over data.
  const count = async (sql, table) => Number((await sql`select count(*)::bigint as n from ${sql(table)}`)[0].n);
  const already = [];
  for (const table of order) if ((await count(to, table)) > 0) already.push(table);
  if (already.length && !flag("--force")) throw new Error(`the target already has rows in: ${already.join(", ")}. Nothing was copied (use --force only on purpose).`);

  if (flag("--dry")) {
    for (const table of order) say(`  ${table}: ${await count(from, table)} rows to copy`);
    say("dry run: nothing copied");
  } else {
    if (flag("--freeze")) {
      await setFrozen(from, true);
      frozen = true;
      say("✓ source read-only from now on (a write there would fail, not go missing)");
    }
    // 3. Copy, table by table, in batches: each batch leaves as JSON and is rebuilt on the other side
    //    by Postgres itself (json_populate_recordset), so every type (jsonb, timestamps, uuids,
    //    arrays) arrives exactly, and it works through any connection pooler (no COPY needed).
    const BATCH = 500;
    for (const table of order) {
      const columns = (await from`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table} order by ordinal_position`).map((r) => r.column_name);
      const list = columns.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
      const name = `"${table.replace(/"/g, '""')}"`;
      for (let offset = 0; ; offset += BATCH) {
        const [{ rows }] = await from.unsafe(`select coalesce(json_agg(t), '[]'::json)::text as rows from (select * from ${name} order by ${list} limit ${BATCH} offset ${offset}) t`);
        if (rows === "[]") break;
        await to.unsafe(`insert into ${name} (${list}) select ${list} from json_populate_recordset(null::${name}, $1::json)`, [rows]);
        if (JSON.parse(rows).length < BATCH) break;
      }
    }
    say("✓ rows copied");
    // 4. Serial counters past the copied ids.
    const serials = await from`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and column_default like 'nextval(%'`;
    for (const { table_name: table, column_name: column } of serials) {
      await to.unsafe(`select setval(pg_get_serial_sequence('"${table}"', '${column}'), coalesce((select max("${column}") from "${table}"), 1), (select max("${column}") from "${table}") is not null)`);
    }
    say(`✓ ${serials.length} counters moved on`);
    // Supabase also serves every public table through its own web API (Data API). Row level
    // security with no policies closes that door; the app connects as the tables' owner, which RLS
    // doesn't apply to, so nothing in the app changes.
    if (/supabase\.(co|com)$/i.test(new URL(TO).hostname)) {
      for (const table of order) await to.unsafe(`alter table "${table.replace(/"/g, '""')}" enable row level security`);
      say(`✓ row level security on for all ${order.length} tables (Supabase's web API can't read them)`);
    }
  }

  // 5. Every table: the same number of rows on both sides.
  let mismatched = 0;
  for (const table of order) {
    const [a, b] = [await count(from, table), await count(to, table)];
    if (!flag("--dry") && a !== b) mismatched += 1;
    say(`  ${a === b || flag("--dry") ? "✓" : "✗"} ${table}: ${a}${flag("--dry") ? "" : ` → ${b}`}`);
  }
  if (mismatched) throw new Error(`${mismatched} table(s) don't match`);
  say(flag("--dry") ? "dry run done" : `✓ all ${order.length} tables match`);
} catch (error) {
  // Messages from the databases can carry addresses; keep to the kind and code, plus our own words.
  console.error(`✗ ${error.code ? `${error.code} ` : ""}${String(error.message).replace(/postgres(ql)?:\/\/\S+/g, "postgres://…")}`);
  process.exitCode = 1;
  if (frozen) {
    // The move didn't happen: the source goes back to serving the app as before.
    await setFrozen(from, false).then(
      () => console.error("  the source is writable again"),
      () => console.error("  ✗ couldn't make the source writable again: run node scripts/move-db.mjs --unfreeze"),
    );
  }
} finally {
  await Promise.allSettled([from.end({ timeout: 5 }), to.end({ timeout: 5 })]);
}
