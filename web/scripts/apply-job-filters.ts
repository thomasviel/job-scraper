import fs from "fs";
import path from "path";
import dotenv from "dotenv";

const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient } from "../src/utils/supabase/server";
import { hideFilteredJobs, type FilterableJob } from "../src/lib/fr/jobFilters";

/**
 * Fork addition: applies the common filters (distance, excluded title words; Settings > Search >
 * French sources) to the jobs already saved. New jobs are filtered when they are saved.
 * Only jobs not yet reviewed are touched (is_interested empty, not applied).
 *
 *   npx tsx scripts/apply-job-filters.ts --dry-run    # list the jobs that would be hidden
 *   npx tsx scripts/apply-job-filters.ts              # hide them (saved as not interested)
 */
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const supabase = createSupabaseStaticClient();
  const jobs: FilterableJob[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("jobs")
      .select("job_id, job_title, location, workplace_type, description, provider")
      .is("is_interested", null)
      .is("application_date", null)
      .eq("is_active", true)
      .or("status.is.null,status.not.in.(applied,interviewing,rejected,offer)")
      .order("job_id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    jobs.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  console.log(`${jobs.length} job(s) not reviewed yet.${dryRun ? " Dry run: nothing is changed." : ""}`);
  const hidden = await hideFilteredJobs(supabase, jobs, { dryRun });
  console.log(`Done. ${hidden} job(s) ${dryRun ? "would be hidden" : "hidden"}.`);
}

main().catch((err) => {
  console.error("Fatal error:", err?.message || err);
  process.exit(1);
});
