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
  {
    id: "fr_20261206_01_hidden_reason_and_thin_ads",
    title: "Hidden job reasons, ads without text",
    description:
      "Why a job was hidden by the filters (admin page), the AI second opinion on suspicious ones, and a flag for jobs saved without the ad text (indicative score).",
    sql: `-- 1. Why the filters hid a job (src/lib/fr/jobFilters.ts), shown on /admin/ecartees.
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_hidden_reason" text;
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_hidden_at" timestamp with time zone;
-- A hidden job whose title still matches what the person looks for, and the AI's opinion on it.
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_hidden_suspect" boolean;
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_ai_verdict" text;
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_ai_checked_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "jobs_fr_hidden_at_idx" ON "public"."jobs" ("fr_hidden_at" DESC) WHERE "fr_hidden_reason" IS NOT NULL;

-- 2. Ads saved without their text (e-mail alerts): the score only rests on the title.
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_thin_ad" boolean GENERATED ALWAYS AS (
  coalesce(length("description"), 0) < 400
  OR "description" ILIKE '%Pas de texte d''annonce%'
  OR "description" ILIKE '%sans texte dans l''e-mail%'
) STORED;

-- 3. Record migration
INSERT INTO "public"."schema_migrations" ("version") VALUES ('fr_20261206_01_hidden_reason_and_thin_ads') ON CONFLICT DO NOTHING;`,
  },
  {
    id: "fr_20261206_02_also_on",
    title: "Other sites of a job",
    description: "The other sites that posted the same job (duplicates merged by src/lib/fr/dedup.ts), shown as \"Aussi sur\".",
    sql: `-- 1. [{provider, url}] of the duplicates of this job found on other sites.
ALTER TABLE "public"."jobs" ADD COLUMN IF NOT EXISTS "fr_also_on" jsonb;

-- 2. Record migration
INSERT INTO "public"."schema_migrations" ("version") VALUES ('fr_20261206_02_also_on') ON CONFLICT DO NOTHING;`,
  },
];
