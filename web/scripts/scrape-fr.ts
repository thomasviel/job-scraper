import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// Load env files the same way as scripts/scrape-jobs.ts
const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient } from "../src/utils/supabase/server";
import { getExistingJobsCache, saveJobsToSupabase } from "../src/lib/scraper";
import { withTelemetry } from "../src/lib/telemetry";
import { loadFrSourceSettings, saveFrSourceSettings } from "../src/lib/fr/config";
import { fetchAdzunaJobs } from "../src/lib/fr/adzuna";

/**
 * French job sources (fork addition): Adzuna for now.
 *
 *   npx tsx scripts/scrape-fr.ts             # normal run (respects min_hours_between_runs)
 *   npx tsx scripts/scrape-fr.ts --dry-run   # show what would be saved, write nothing
 *   npx tsx scripts/scrape-fr.ts --force     # ignore min_hours_between_runs
 */
async function run(ctx?: { setMetrics: (m: Record<string, any>) => void; setSummary: (s: string) => void }) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force") || args.includes("-f");

  console.log("=================== French sources (Adzuna) ===================");
  console.log(`[CLI] dryRun=${dryRun} force=${force}`);

  const supabase = createSupabaseStaticClient();
  const settings = await loadFrSourceSettings(supabase);
  const adzuna = settings.adzuna;

  if (!adzuna.enabled) {
    console.log("ℹ️ Adzuna is disabled in Settings > Search > Sources françaises. Nothing to do.");
    ctx?.setSummary("Adzuna disabled.");
    return;
  }

  const appId = adzuna.app_id || process.env.ADZUNA_APP_ID || "";
  const appKey = adzuna.app_key || process.env.ADZUNA_APP_KEY || "";
  if (!appId || !appKey) {
    throw new Error("Adzuna is enabled but no App ID / App Key is configured (settings or ADZUNA_APP_ID / ADZUNA_APP_KEY).");
  }
  if (adzuna.keywords.length === 0) {
    throw new Error("Adzuna is enabled but no keywords are configured.");
  }

  if (!force && adzuna.last_run_at) {
    const hoursSince = (Date.now() - Date.parse(adzuna.last_run_at)) / 36e5;
    if (hoursSince < adzuna.min_hours_between_runs) {
      console.log(
        `ℹ️ Last Adzuna call was ${hoursSince.toFixed(1)}h ago (minimum ${adzuna.min_hours_between_runs}h, to spare the API quota). Skipping. Use --force to override.`
      );
      ctx?.setSummary(`Skipped: last Adzuna call ${hoursSince.toFixed(1)}h ago.`);
      return;
    }
  }

  const dedupCache = await getExistingJobsCache(supabase);
  const { jobs, stats } = await fetchAdzunaJobs(adzuna, { appId, appKey }, dedupCache);

  // The API call counts against the quota even in dry-run, so record it.
  await saveFrSourceSettings(supabase, {
    ...settings,
    adzuna: { ...adzuna, last_run_at: new Date().toISOString() },
  });

  console.log(
    `[Adzuna] ${stats.total_available} available, ${stats.returned} returned -> kept ${stats.kept} ` +
      `(duplicates ${stats.skipped_duplicate}, title without required word ${stats.skipped_title_not_required}, ` +
      `excluded titles ${stats.skipped_excluded_title}, ` +
      `contract ${stats.skipped_contract}, part time ${stats.skipped_part_time})`
  );

  let saved = 0;
  if (dryRun) {
    jobs.forEach((j, i) =>
      console.log(`  ${i + 1}. [${j.job_id}] ${j.job_title} @ ${j.company ?? "-"} — ${j.location ?? "-"} (${j.posted_at?.slice(0, 10) ?? "?"})`)
    );
  } else if (jobs.length > 0) {
    saved = await saveJobsToSupabase(supabase, jobs);
  }
  console.log(`Adzuna done. ${dryRun ? "Dry-run, nothing saved." : `Saved ${saved} new job(s).`}`);

  ctx?.setMetrics({ jobs_saved: saved, sources: ["adzuna"], dry_run: dryRun, ...stats });
  ctx?.setSummary(dryRun ? `Adzuna dry-run: ${stats.kept} job(s) would be saved.` : `Adzuna: saved ${saved} new job(s).`);
}

async function main() {
  await withTelemetry({ workflowName: "French Sources (Adzuna)", workflowId: "scrape_jobs" }, async (ctx) => {
    await run(ctx);
  });
}

main().catch((err) => {
  console.error("Fatal error in French sources scraper:", err?.message || err);
  process.exit(1);
});
