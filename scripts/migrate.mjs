// Applies database migrations. On Vercel this runs before every build (see vercel.json);
// locally, PGlite migrates itself on first use, so this is only needed against a real DATABASE_URL.
import { isNeonUrl, migrationsFolder, postgresDb } from "../server/db/client.js";
import { env } from "../server/env.js";

const url = env.databaseUrl;
if (!url) {
  if (env.isProd) {
    console.error(
      "Database connection missing: set DATABASE_URL or connect kiriyaa with kData_DATABASE_URL.",
    );
    process.exit(1);
  }
  console.log(
    "No production database configured; development uses PGlite, which migrates on start.",
  );
  process.exit(0);
}

// Supabase (plain Postgres) migrates over a direct/session connection when DATABASE_MIGRATE_URL is
// set (the transaction pooler can't hold the migrator's session); Neon still migrates over HTTP.
const migrateUrl = process.env.DATABASE_MIGRATE_URL || url;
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
