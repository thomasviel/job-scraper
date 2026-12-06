import fs from "fs";
import path from "path";
import dotenv from "dotenv";

const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient } from "../src/utils/supabase/server";
import { hideFilteredJobs, type FilterableJob } from "../src/lib/fr/jobFilters";
import { hideExcludedCompanyJobs } from "../src/lib/fr/companyFilter";
import { fetchHelloWorkSector } from "../src/lib/fr/emailAlerts/hellowork";
import { convertHtmlToMarkdown } from "../src/lib/scraper/html-to-markdown";

/**
 * Fork addition: applies the common filters (distance, excluded title words) and the company
 * exclusion (Settings > Search > French sources) to the jobs already saved. New jobs are filtered
 * when they are saved. HelloWork jobs saved before the sector was collected get it first
 * ("Secteur : ... • ESN"), so the company exclusion can see it, and descriptions saved with raw
 * HTML tags are converted to Markdown.
 * Only jobs not yet reviewed are touched (is_interested empty, not applied).
 *
 *   npx tsx scripts/apply-job-filters.ts --dry-run    # list the jobs that would be hidden
 *   npx tsx scripts/apply-job-filters.ts              # hide them (saved as not interested)
 */
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const supabase = createSupabaseStaticClient();
  const jobs: (FilterableJob & { company?: string | null })[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("jobs")
      .select("job_id, job_title, company, location, workplace_type, description, provider, salary_min, salary_max")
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

  // Descriptions saved with raw HTML tags (escaped HTML from Greenhouse, before the converter decoded it).
  for (const job of jobs) {
    if (!/<(p|div|li|ul|ol|span|br|strong|em|h[1-6])[\s>/]/i.test(job.description || "")) continue;
    const fixed = convertHtmlToMarkdown(job.description);
    if (!fixed || fixed === job.description) continue;
    job.description = fixed;
    console.log(`  ~ HTML description converted: ${job.company ?? "?"} — ${job.job_title ?? "?"}`);
    if (!dryRun) {
      const { error } = await supabase.from("jobs").update({ description: fixed }).eq("job_id", job.job_id);
      if (error) console.warn(`  ! ${job.job_id} : ${error.message}`);
    }
  }

  // HelloWork / Free-Work "remote" tags (schema.org TELECOMMUTE) mean some remote days, not fully remote.
  for (const job of jobs as any[]) {
    if (job.workplace_type !== "remote" || !["hellowork", "freework"].includes(job.provider)) continue;
    job.workplace_type = "hybrid";
    console.log(`  ~ remote -> hybrid: ${job.company ?? "?"} — ${job.job_title ?? "?"}`);
    if (!dryRun) {
      const { error } = await supabase.from("jobs").update({ workplace_type: "hybrid" }).eq("job_id", job.job_id);
      if (error) console.warn(`  ! ${job.job_id} : ${error.message}`);
    }
  }

  // Adzuna placeholder salaries (1 €) saved before they were ignored.
  for (const job of jobs as any[]) {
    if (job.provider !== "adzuna" || !((job.salary_min && job.salary_min < 1000) || (job.salary_max && job.salary_max < 1000))) continue;
    console.log(`  ~ salary placeholder removed: ${job.company ?? "?"} — ${job.job_title ?? "?"}`);
    if (!dryRun) {
      const { error } = await supabase
        .from("jobs")
        .update({ salary_min: null, salary_max: null, salary_currency: null, salary_period: null })
        .eq("job_id", job.job_id);
      if (error) console.warn(`  ! ${job.job_id} : ${error.message}`);
    }
  }

  // HelloWork sector, missing from jobs saved before it was collected.
  for (const job of jobs) {
    const id = String(job.job_id).match(/^hellowork_(\d+)$/)?.[1];
    if (!id || (job.description || "").includes("**Secteur :**")) continue;
    const line = await fetchHelloWorkSector(id);
    if (!line) continue;
    job.description = `${(job.description || "").trimEnd()}\n\n${line}`.trim();
    console.log(`  + ${job.company ?? "?"} — ${job.job_title ?? "?"} : ${line.replace(/\*/g, "")}`);
    if (!dryRun) {
      const { error } = await supabase.from("jobs").update({ description: job.description }).eq("job_id", job.job_id);
      if (error) console.warn(`  ! ${job.job_id} : ${error.message}`);
    }
  }

  const ids = jobs.map((j) => String(j.job_id));
  if (dryRun) {
    const { loadFrSourceSettings } = await import("../src/lib/fr/config");
    const { buildCompanyExclusion } = await import("../src/lib/fr/companyFilter");
    const settings = (await loadFrSourceSettings(supabase)).companies;
    const isExcluded = settings.enabled ? buildCompanyExclusion(settings) : null;
    for (const j of jobs) {
      const reason = isExcluded?.(j);
      if (reason) console.log(`  ⊘ Would hide (excluded company): ${j.company} — ${j.job_title} [${reason}]`);
    }
  } else {
    await hideExcludedCompanyJobs(supabase, ids, jobs);
  }
  const hidden = await hideFilteredJobs(supabase, jobs, { dryRun });
  await backfillHiddenReasons(supabase, dryRun);
  console.log(`Done. ${hidden} job(s) ${dryRun ? "would be hidden" : "hidden"}.`);
}

main().catch((err) => {
  console.error("Fatal error:", err?.message || err);
  process.exit(1);
});

/**
 * Fork: jobs hidden before the reasons were saved (fr_hidden_reason empty): finds the filter that
 * hides them today and saves it, so they show up on /admin/ecartees. Jobs the person marked
 * herself are never touched (they have an application date or a status other than new).
 */
async function backfillHiddenReasons(supabase: ReturnType<typeof createSupabaseStaticClient>, dryRun: boolean) {
  const { loadFrSourceSettings } = await import("../src/lib/fr/config");
  const { buildCompanyExclusion } = await import("../src/lib/fr/companyFilter");
  const { buildJobFilter } = await import("../src/lib/fr/jobFilters");
  const { isSuspect, profileKeywords } = await import("../src/lib/fr/hiddenJobs");
  const { data, error } = await supabase
    .from("jobs")
    .select("job_id, job_title, company, location, workplace_type, description, provider, scraped_at")
    .eq("is_interested", false)
    .is("fr_hidden_reason", null)
    .is("application_date", null)
    .limit(2000);
  if (error) {
    console.warn(`[Backfill] Skipped: ${error.message}`);
    return;
  }
  const fr = await loadFrSourceSettings(supabase);
  const byCompany = fr.companies.enabled ? buildCompanyExclusion(fr.companies) : null;
  const byFilter = await buildJobFilter(fr.filters);
  const keywords = await profileKeywords(supabase);
  let done = 0;
  for (const job of data || []) {
    const reason = byCompany?.(job as any) || (await byFilter(job as any));
    if (!reason) continue;
    done++;
    if (dryRun) continue;
    await supabase
      .from("jobs")
      .update({ fr_hidden_reason: reason, fr_hidden_at: job.scraped_at, fr_hidden_suspect: isSuspect(job.job_title, reason, keywords) })
      .eq("job_id", job.job_id);
  }
  console.log(`[Backfill] ${done} offre(s) déjà masquée(s) : raison ${dryRun ? "trouvée" : "enregistrée"}.`);

  // Suspect flags of jobs not reviewed by the AI yet, recomputed with today's rule.
  const { data: flagged } = await supabase
    .from("jobs")
    .select("job_id, job_title, fr_hidden_reason, fr_hidden_suspect")
    .eq("is_interested", false)
    .not("fr_hidden_reason", "is", null)
    .is("fr_ai_checked_at", null)
    .limit(2000);
  let changed = 0;
  for (const job of flagged || []) {
    const suspect = isSuspect(job.job_title, job.fr_hidden_reason!, keywords);
    if (suspect === Boolean(job.fr_hidden_suspect)) continue;
    changed++;
    if (!dryRun) await supabase.from("jobs").update({ fr_hidden_suspect: suspect }).eq("job_id", job.job_id);
  }
  if (changed) console.log(`[Backfill] ${changed} indicateur(s) « à vérifier » recalculé(s).`);
}
