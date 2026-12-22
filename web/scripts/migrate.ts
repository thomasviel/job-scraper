import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// 1. Load env files
const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient, isSupabaseConfigured } from "../src/utils/supabase/server";
import { runPendingMigrations } from "../src/lib/setup/runMigrations";

/**
 * Applies pending database migrations.
 *
 * Run by every automation workflow before it touches the database, so cloud-only
 * users (who never launch the app locally) still receive schema updates.
 *
 * Exits non-zero when migrations remain outstanding, which fails the workflow
 * loudly instead of letting the scraper run against a stale schema.
 */
async function main() {
  console.log("=== JobTrack: Database Migration Check ===");

  if (!isSupabaseConfigured()) {
    console.error("[ERROR] Supabase credentials are missing. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }

  const supabase = createSupabaseStaticClient();
  // Fork: a database briefly unreachable (Cloudflare 522/5xx, network) is retried twice, 1 then 2
  // minutes later, instead of failing the whole workflow at once.
  let result = await runPendingMigrations(supabase, true);
  for (const waitMin of [1, 2]) {
    if (result.ok) break;
    console.warn(`[WARN] Migration check failed, new try in ${waitMin} min: ${shortReason(result.reason)}`);
    await new Promise((r) => setTimeout(r, waitMin * 60_000));
    result = await runPendingMigrations(supabase, true);
  }

  if (result.appliedCount > 0) {
    console.log(`[OK] Applied ${result.appliedCount} migration(s).`);
  }

  if (result.ok) {
    console.log("[OK] Database schema is up to date.");
    return;
  }

  console.error(`[ERROR] ${result.remaining} migration(s) still pending.`);
  if (result.reason) console.error(`        ${shortReason(result.reason)}`);
  process.exit(1);
}

/** An error page from the database host is a whole HTML page: keep its title and error code only. */
function shortReason(reason?: string | null): string {
  if (!reason) return "";
  if (!/<html|<!DOCTYPE/i.test(reason)) return reason;
  const code = reason.match(/Error code (\d+)/i)?.[1];
  const title = reason.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
  return `database host error page${code ? ` (code ${code})` : ""}${title ? `: ${title}` : ""}`;
}

main().catch((error) => {
  console.error("[ERROR] Migration check failed:", error?.message || error);
  process.exit(1);
});
