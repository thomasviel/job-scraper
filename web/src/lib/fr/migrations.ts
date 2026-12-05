import type { Migration } from "../setup/migrations";

/**
 * Database migrations for this fork's French sources. Appended to upstream's ALL_MIGRATIONS
 * (see the end of src/lib/setup/migrations.ts), so they are applied by the same startup and
 * workflow migration runner.
 */
export const FR_MIGRATIONS: Migration[] = [
  {
    id: "fr_20261203_01_french_source_settings",
    title: "French job sources settings",
    description:
      "Adds the fr_source_settings table holding the configuration of the French job sources (Adzuna, email alerts, France Travail).",
    sql: `-- 1. Single-row settings table for the French sources (API keys included).
CREATE TABLE IF NOT EXISTS "public"."fr_source_settings" (
    "id" integer PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
    "config" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

-- RLS on without policies: only the service role (server code, workflows) can read it.
ALTER TABLE "public"."fr_source_settings" ENABLE ROW LEVEL SECURITY;

INSERT INTO "public"."fr_source_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;

-- 2. Record migration
INSERT INTO "public"."schema_migrations" ("version") VALUES ('fr_20261203_01_french_source_settings') ON CONFLICT DO NOTHING;`,
  },
  {
    id: "fr_20261205_01_access_log",
    title: "Access log",
    description:
      "Adds the fr_access_log table: logins, failed logins, logouts and visits (date, account, device type), read by the admin.",
    sql: `-- 1. Access log (src/lib/fr/auth.ts): no IP address, no record of what is done in the app.
CREATE TABLE IF NOT EXISTS "public"."fr_access_log" (
    "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "at" timestamp with time zone NOT NULL DEFAULT now(),
    "kind" text NOT NULL CHECK ("kind" IN ('login', 'visit', 'failed_login', 'logout')),
    "account" text NOT NULL,
    "device" text
);
CREATE INDEX IF NOT EXISTS "fr_access_log_at_idx" ON "public"."fr_access_log" ("at" DESC);

-- RLS on without policies: only the service role (server code) can read or write it.
ALTER TABLE "public"."fr_access_log" ENABLE ROW LEVEL SECURITY;

-- 2. Record migration
INSERT INTO "public"."schema_migrations" ("version") VALUES ('fr_20261205_01_access_log') ON CONFLICT DO NOTHING;`,
  },
];
