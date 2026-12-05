// Server configuration. Everything secret comes from environment variables (Vercel project settings,
// or `.env.local` in development). Development gets safe stand-ins so the app runs with zero setup;
// production refuses to authenticate anyone if a required secret is missing.

import { PRIMARY_DATABASE } from "./db/primary.js";

// If a client bundle ever imports server code, this marker lands in it and the leak check fails the build.
globalThis.__kiriyaServerOnly = "KIRIYA_SERVER_ONLY";

const isProd = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";

function optional(name, fallback = undefined) {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

/** The variable that holds production's database address, by the switch (for error messages). */
export const databaseVariable = () => (PRIMARY_DATABASE === "supabase" ? "SUPABASE_DATABASE_URL" : "DATABASE_URL (or kData_DATABASE_URL)");

/** The address of one of production's databases ("neon" or "supabase"); undefined if not set here. */
export function databaseUrlFor(which) {
  return which === "supabase" ? optional("SUPABASE_DATABASE_URL") : optional("DATABASE_URL", optional("kData_DATABASE_URL"));
}

export const env = {
  isProd,
  siteUrl: optional("SITE_URL", isProd ? "https://kiriya.love" : "http://localhost:5173"),
  timeZone: optional("KIRIYA_TZ", "Asia/Singapore"),

  // Production's database (server/db/primary.js says which). Neon: the kiriyaa integration's kData
  // prefix, explicit DATABASE_URL first. Supabase: its own variable, so it can be set up ahead of time.
  // Development (none set) uses PGlite.
  databaseUrl: databaseUrlFor(PRIMARY_DATABASE),
  // Where migrations run (Supabase's session pooler; Neon migrates over the app's own address).
  migrateUrl: PRIMARY_DATABASE === "supabase" ? optional("SUPABASE_MIGRATE_URL", optional("DATABASE_MIGRATE_URL", databaseUrlFor("supabase"))) : optional("DATABASE_MIGRATE_URL", databaseUrlFor("neon")),

  sessionSecret: optional("SESSION_SECRET", isProd ? undefined : "dev-only-session-secret-change-me-0123456789"),
  kiriyaPassphraseHash: optional("KIRIYA_PASSPHRASE_HASH"),
  adminPassphraseHash: optional("ADMIN_PASSPHRASE_HASH"),

  cronSecret: optional("CRON_SECRET"),
  qstashToken: optional("QSTASH_TOKEN"),
  qstashUrl: optional("QSTASH_URL"),
  qstashCurrentSigningKey: optional("QSTASH_CURRENT_SIGNING_KEY"),
  qstashNextSigningKey: optional("QSTASH_NEXT_SIGNING_KEY"),

  vapidPublicKey: optional("VAPID_PUBLIC_KEY", optional("VITE_VAPID_PUBLIC_KEY")),
  vapidPrivateKey: optional("VAPID_PRIVATE_KEY"),
  vapidSubject: optional("VAPID_SUBJECT"),

  // Native push for the kiriya.love iPhone app (Apple Push Notification service, token auth).
  // APNS_KEY is the .p8 file's contents; "\n" sequences are accepted for one-line env values.
  apnsKey: optional("APNS_KEY"),
  apnsKeyId: optional("APNS_KEY_ID"),
  apnsTeamId: optional("APNS_TEAM_ID", "9W8CN9V8NR"),
  apnsBundleId: optional("APNS_BUNDLE_ID", "love.kiriya.app"),
  // Origins allowed to call the API with a bearer token: the bundled iPhone app, plus any extra
  // listed (comma-separated) for local testing of the bundle from another port.
  appOrigins: ["capacitor://localhost", ...(process.env.APP_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean)],

  blobToken: optional("BLOB_READ_WRITE_TOKEN"),
  blobStoreId: optional("BLOB_STORE_ID"),
  blobWebhookPublicKey: optional("BLOB_WEBHOOK_PUBLIC_KEY"),

  openaiApiKey: optional("OPENAI_API_KEY"),
  openaiModel: optional("OPENAI_MODEL", "gpt-5.4-mini-2026-03-17"),
};

export function requireEnv(key) {
  const value = env[key];
  if (!value) throw new Error(`Missing configuration: ${key}`);
  return value;
}
