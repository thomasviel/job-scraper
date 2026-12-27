import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// 1. Load env files
const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient } from "../src/utils/supabase/server";
import { withTelemetry, TelemetryContext } from "../src/lib/telemetry";
import { Impit } from "impit";

let linkedinSession: Impit | null = null;
function getLinkedInClient(): Impit {
  if (!linkedinSession) {
    linkedinSession = new Impit({ browser: "chrome" });
  }
  return linkedinSession;
}

const INACTIVE_KEYWORDS = [
  "this job is no longer available",
  "job is closed",
  "no longer accepting applications",
];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ManagerCliArgs {
  limit?: number;
  force?: boolean;
  dryRun?: boolean;
}

function parseManagerCliArgs(): ManagerCliArgs {
  const args = process.argv.slice(2);
  const result: ManagerCliArgs = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") {
      result.dryRun = true;
    } else if (arg === "--force" || arg === "-f") {
      result.force = true;
    } else if (arg.startsWith("--limit=")) {
      const lim = parseInt(arg.split("=")[1], 10);
      if (!isNaN(lim) && lim > 0) result.limit = lim;
    } else if (arg === "--limit" && args[i + 1]) {
      const lim = parseInt(args[++i], 10);
      if (!isNaN(lim) && lim > 0) result.limit = lim;
    }
  }
  return result;
}

const BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
/** Sources whose pages can't be read by a script (bot protection, tracking links, terms): an offer is
 * considered gone after this many days, as job boards usually remove offers after about a month. */
const MAX_AGE_DAYS_UNCHECKABLE = 30;

interface JobToCheck {
  job_id: string;
  job_title: string | null;
  company: string | null;
  last_checked: string | null;
  provider: string | null;
  posted_at: string | null;
  scraped_at: string | null;
}

/** France Travail public offer page: 404 once the offer is closed. */
async function checkFranceTravail(id: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://candidat.francetravail.fr/offres/recherche/detail/${encodeURIComponent(id)}`, {
      headers: { "User-Agent": BROWSER_UA, "Accept-Language": "fr-FR,fr;q=0.9" },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) return null;
    const html = await res.text();
    if (/n'est plus en ligne|offre cl[ôo]tur[ée]e/i.test(html)) return false;
    return true;
  } catch (err: any) {
    console.warn(`  [France Travail] Network check error for ${id}:`, err.message);
    return null;
  }
}

/** Meteojob public offer page: a removed offer redirects to a search page. */
async function checkMeteojob(id: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://www.meteojob.com/jobs/${encodeURIComponent(id)}`, {
      headers: { "User-Agent": BROWSER_UA, "Accept-Language": "fr-FR,fr;q=0.9" },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) return null;
    await res.body?.cancel();
    return new URL(res.url).pathname.replace(/\/$/, "") === `/jobs/${id}`;
  } catch (err: any) {
    console.warn(`  [Meteojob] Network check error for ${id}:`, err.message);
    return null;
  }
}

async function checkJob(job: JobToCheck): Promise<boolean | null> {
  const provider = job.provider || "linkedin";
  const id = job.job_id.replace(/^[a-z_]+_/, "");
  // Fork: a company to contact for a spontaneous application, not a published offer: never expires.
  if (provider === "spontaneous") return true;
  if (provider === "francetravail") return checkFranceTravail(id);
  if (provider === "meteojob") return checkMeteojob(id);
  if (provider === "linkedin" || provider === "careers_future" || ["greenhouse", "lever", "ashby"].includes(provider)) {
    return checkJobActive(job.job_id, provider);
  }
  // HelloWork, Adzuna, Indeed, Free-Work…: pages not readable by a script, judged by age.
  const since = job.posted_at || job.scraped_at;
  if (!since) return true;
  return Date.now() - new Date(since).getTime() < MAX_AGE_DAYS_UNCHECKABLE * 24 * 60 * 60 * 1000;
}

async function checkJobActive(jobId: string, provider?: string | null): Promise<boolean | null> {
  // 1. CareersFuture Liveness Check
  if (provider === "careers_future") {
    const cfUrl = `https://api.mycareersfuture.gov.sg/v2/jobs/${jobId.trim()}`;
    try {
      const res = await fetch(cfUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(12000),
      });

      if (res.status === 404) {
        return false; // Confirmed closed/removed
      }

      if (res.status >= 400) {
        return null; // Server or rate error, inconclusive
      }

      const data = await res.json().catch(() => null);
      if (!data) return null;

      if (data.status === "closed" || data.isClosed === true) {
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`  [CareersFuture] Network check error for ${jobId}:`, err.message);
      return null;
    }
  }

  // 2. Direct ATS Boards (Greenhouse, Lever, Ashby)
  if (provider === "greenhouse" || provider === "lever" || provider === "ashby") {
    // Direct ATS jobs are actively verified during ATS fetch cycles
    return true;
  }

  // 3. LinkedIn Guest Liveness Check
  const url = `https://www.linkedin.com/jobs/view/${jobId}/`;
  try {
    const client = getLinkedInClient();
    const res = await client.fetch(url, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    if (res.status === 404) {
      return false; // Inactive
    }

    if (res.status >= 400) {
      // 429 or server error, assume inconclusive to protect from false expiration
      return null;
    }

    const html = (await res.text()).toLowerCase();
    for (const keyword of INACTIVE_KEYWORDS) {
      if (html.includes(keyword)) {
        return false; // Inactive
      }
    }

    return true; // Still active
  } catch (err: any) {
    console.warn(`  [LinkedIn] Network check error for ${jobId}:`, err.message);
    return null;
  }
}

async function runJobManager(ctx?: TelemetryContext) {
  console.log("=== Starting Job Liveness Manager (TypeScript) ===");
  const cli = parseManagerCliArgs();
  console.log(`[CLI] Options: limit=${cli.limit ?? "default (80)"}, force=${Boolean(cli.force)}, dryRun=${Boolean(cli.dryRun)}`);

  const supabase = createSupabaseStaticClient();

  // One-off repair: before 2026-12-19 every offer was checked on LinkedIn, so France Travail, Meteojob
  // or e-mail alert offers were wrongly closed (their LinkedIn page does not exist). They are checked
  // again with the right method and reopened when still online. Applied offers are reopened too, so
  // they come back in the applications list. Once rechecked, last_checked is past the fix date.
  if (!cli.dryRun) {
    const { data: wronglyClosed } = await supabase
      .from("jobs")
      .select("job_id, job_title, company, last_checked, provider, posted_at, scraped_at")
      .eq("is_active", false)
      .eq("job_state", "closed")
      .not("provider", "in", "(linkedin,greenhouse,lever,ashby,careers_future)")
      .not("provider", "is", null)
      .lt("last_checked", "2026-12-19T12:00:00Z")
      .or("is_interested.is.null,is_interested.eq.true,application_date.not.is.null")
      .limit(200);
    let reopened = 0;
    for (const job of (wronglyClosed || []) as JobToCheck[]) {
      const alive = await checkJob(job);
      const update: Record<string, unknown> = { last_checked: new Date().toISOString() };
      if (alive === true) {
        update.is_active = true;
        update.job_state = "new";
        reopened++;
        console.log(`  ↺ Reopened ${job.job_id} ("${job.job_title}"): still online, wrongly closed by the old LinkedIn check.`);
      }
      await supabase.from("jobs").update(update).eq("job_id", job.job_id);
      if (["francetravail", "meteojob"].includes(job.provider || "")) await sleep(2000 + Math.floor(Math.random() * 2000));
    }
    if (wronglyClosed?.length) console.log(`Repair: ${wronglyClosed.length} wrongly closed offer(s) rechecked, ${reopened} reopened.`);
  }

  // Offers still shown in the lists (not hidden, not applied to) that weren't checked in the last day.
  // Applied offers are never closed here: closing would remove them from the applications list.
  const oneDayAgo = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString();
  const limitCount = cli.limit || 80;

  let query = supabase
    .from("jobs")
    .select("job_id, job_title, company, last_checked, provider, posted_at, scraped_at")
    .eq("is_active", true)
    .eq("job_state", "new")
    .in("status", ["new", "tailored", "resume_generated"])
    .is("application_date", null)
    .or("is_interested.is.null,is_interested.eq.true");

  if (!cli.force) {
    query = query.or(`last_checked.is.null,last_checked.lt.${oneDayAgo}`);
  }

  query = query.order("last_checked", { ascending: true, nullsFirst: true }).limit(limitCount);

  const { data: jobsToCheck, error } = await query;

  if (error) {
    console.error("Error fetching jobs to check:", error.message);
    throw error;
  }

  if (!jobsToCheck || jobsToCheck.length === 0) {
    console.log("No jobs require expiry checks at this time.");
    ctx?.setMetrics({ jobs_checked: 0, jobs_active: 0, jobs_closed: 0, inconclusive: 0 });
    ctx?.setSummary("No active jobs overdue for availability check.");
    return;
  }

  console.log(`Checking status of ${jobsToCheck.length} active jobs...`);
  let activeCount = 0;
  let closedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < jobsToCheck.length; i++) {
    const job = jobsToCheck[i];
    console.log(`[${i + 1}/${jobsToCheck.length}] Checking job ${job.job_id} ("${job.job_title}" at "${job.company}", Provider: ${job.provider || "linkedin"})...`);

    const isActive = await checkJob(job as JobToCheck);

    if (isActive === false) {
      console.log(`  ✗ Job ${job.job_id} is CLOSED / INACTIVE. Marking is_active=false.`);
      if (!cli.dryRun) {
        await supabase
          .from("jobs")
          .update({
            is_active: false,
            job_state: "closed",
            last_checked: new Date().toISOString(),
          })
          .eq("job_id", job.job_id);
      } else {
        console.log(`  [Dry-Run] Would mark job ${job.job_id} as closed.`);
      }
      closedCount++;
    } else if (isActive === true) {
      console.log(`  ✓ Job ${job.job_id} is still ACTIVE.`);
      if (!cli.dryRun) {
        await supabase
          .from("jobs")
          .update({
            last_checked: new Date().toISOString(),
          })
          .eq("job_id", job.job_id);
      } else {
        console.log(`  [Dry-Run] Would update last_checked for job ${job.job_id}.`);
      }
      activeCount++;
    } else {
      console.log(`  ⚠ Check for job ${job.job_id} inconclusive, skipping.`);
      skippedCount++;
    }

    if (i < jobsToCheck.length - 1) {
      // Polite pace per site; age-only checks need no pause.
      const next = jobsToCheck[i + 1];
      const remote = ["linkedin", "francetravail", "meteojob", "careers_future"].includes(next.provider || "linkedin");
      const delay = remote ? Math.floor(Math.random() * 3000) + 2000 : 0; // 2 to 5s randomized delay
      await sleep(delay);
    }
  }

  console.log("=== Job Liveness Check Finished ===");
  console.log(`Active: ${activeCount} | Closed: ${closedCount} | Inconclusive: ${skippedCount}`);

  if (ctx) {
    ctx.setMetrics({
      jobs_checked: jobsToCheck.length,
      jobs_active: activeCount,
      jobs_closed: closedCount,
      inconclusive: skippedCount,
      dry_run: Boolean(cli.dryRun),
    });
    ctx.setSummary(
      cli.dryRun
        ? `[Dry-Run] Checked ${jobsToCheck.length} jobs: ${activeCount} active, ${closedCount} expired/closed, ${skippedCount} inconclusive.`
        : `Checked ${jobsToCheck.length} jobs: ${activeCount} active, ${closedCount} expired/closed, ${skippedCount} inconclusive.`
    );
  }
}

async function main() {
  await withTelemetry(
    {
      workflowName: "Job Expiration Manager",
      workflowId: "job_manager",
    },
    async (ctx) => {
      await runJobManager(ctx);
    }
  );
}

main().catch((err) => {
  console.error("Fatal error in job manager:", err);
  process.exit(1);
});
