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
];
