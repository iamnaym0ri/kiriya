// Applies database migrations. On Vercel this runs before every build (see vercel.json);
// locally, PGlite migrates itself on first use, so this is only needed against a real DATABASE_URL.
import { isNeonUrl, migrationsFolder, postgresDb } from "../server/db/client.js";
import { databaseVariable, env } from "../server/env.js";

const url = env.databaseUrl;
if (!url) {
  if (env.isProd) {
    // The build stops here, so the deployment already live keeps serving (safe if a variable was forgotten).
    console.error(`Database connection missing: set ${databaseVariable()} in this project's environment variables.`);
    process.exit(1);
  }
  console.log(
    "No production database configured; development uses PGlite, which migrates on start.",
  );
  process.exit(0);
}

// Supabase migrates over its session pooler (SUPABASE_MIGRATE_URL; the transaction pooler can't hold
// the migrator's session); Neon migrates over HTTP (server/env.js migrateUrl).
const migrateUrl = env.migrateUrl || url;
try {
  if (isNeonUrl(migrateUrl)) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    const { migrate } = await import("drizzle-orm/neon-http/migrator");
    await migrate(drizzle({ client: neon(migrateUrl) }), { migrationsFolder });
  } else {
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const { db, client } = await postgresDb(migrateUrl, { max: 1 });
    try {
      await migrate(db, { migrationsFolder });
      // Supabase serves public tables through its own web API unless row level security is on.
      // The app connects as the tables' owner (RLS doesn't apply to it), so this only closes that door,
      // including for tables new migrations just added.
      if (/supabase\.(co|com)$/i.test(new URL(migrateUrl).hostname)) {
        const open = await client`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`;
        for (const { tablename } of open) await client.unsafe(`alter table "${tablename.replace(/"/g, '""')}" enable row level security`);
        if (open.length) console.log(`✓ Row level security switched on for ${open.length} table(s).`);
      }
    } finally {
      await client.end({ timeout: 5 });
    }
  }
  console.log("✓ Migrations applied.");
} catch (error) {
  // Provider errors may include connection strings or query values. Keep build logs secret-free:
  // only the error's kind and code.
  console.error(`Database migration failed (${error?.name ?? "Error"}${error?.code ? ` ${error.code}` : ""}). Check the database connection and migration state before retrying.`);
  process.exitCode = 1;
}
