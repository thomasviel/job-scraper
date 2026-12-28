import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// Load env files the same way as scripts/scrape-jobs.ts
const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient } from "../src/utils/supabase/server";
import { saveJobsToSupabase } from "../src/lib/scraper";
import type { ScrapedJob } from "../src/lib/scraper/types";
import { withTelemetry } from "../src/lib/telemetry";
import { fetchAlertEmails, mailboxConfigured, readEmlFiles, type AlertEmail } from "../src/lib/fr/emailAlerts/mailbox";
import { helloWorkEmailJobsToScraped, isHelloWorkEmail, parseHelloWorkEmail } from "../src/lib/fr/emailAlerts/hellowork";
import { indeedEmailJobsToScraped, isIndeedEmail, parseIndeedEmail } from "../src/lib/fr/emailAlerts/indeed";
import { freeWorkEmailJobsToScraped, isFreeWorkEmail, parseFreeWorkEmail } from "../src/lib/fr/emailAlerts/freework";
import { isMeteojobEmail, meteojobEmailJobsToScraped, parseMeteojobEmail } from "../src/lib/fr/emailAlerts/meteojob";
import { franceTravailEmailJobsToScraped, isFranceTravailEmail, parseFranceTravailEmail } from "../src/lib/fr/emailAlerts/francetravail";
import { adzunaEmailJobsToScraped, adzunaTitleRejection, isAdzunaEmail, parseAdzunaEmail } from "../src/lib/fr/emailAlerts/adzuna";
import { loadFrSourceSettings } from "../src/lib/fr/config";
import { fetchAdeccoFeeds } from "../src/lib/fr/adeccoFeed";

/**
 * Job alert e-mails (fork addition): HelloWork, Adzuna, Meteojob, Free-Work, Indeed and France Travail.
 *
 *   npx tsx scripts/scrape-email-alerts.ts                       # read the mailbox (EMAIL_IMAP_* env), save jobs
 *   npx tsx scripts/scrape-email-alerts.ts --days 7              # look further back (default 3 days)
 *   npx tsx scripts/scrape-email-alerts.ts --dry-run             # show the jobs, save nothing
 *   npx tsx scripts/scrape-email-alerts.ts --file a.eml --dry-run   # test with saved e-mails, no mailbox
 *   add --no-pages to skip reading the job pages (e-mail data only)
 *
 * Jobs already saved are skipped by saveJobsToSupabase (same job_id, or same company + title), so the
 * same e-mail can be read on several days without creating duplicates.
 */
function parseArgs() {
  const args = process.argv.slice(2);
  const files: string[] = [];
  let days = 3;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--file") files.push(args[++i]);
    else if (args[i] === "--days") days = Math.max(1, Math.min(30, Number(args[++i]) || 3));
  }
  return { files, days, dryRun: args.includes("--dry-run"), fetchPages: !args.includes("--no-pages") };
}

async function run(ctx?: { setMetrics: (m: Record<string, any>) => void; setSummary: (s: string) => void }) {
  const cli = parseArgs();
  console.log("=================== Alertes e-mail (HelloWork, Adzuna, Meteojob, Free-Work, Indeed, France Travail) ===================");

  // Adecco has no e-mail alert: its search RSS feeds are read here, mailbox or not.
  const feedJobs: ScrapedJob[] = [];
  if (cli.files.length === 0) {
    try {
      const feeds = (await loadFrSourceSettings(createSupabaseStaticClient())).adecco.feeds;
      if (feeds.length) feedJobs.push(...(await fetchAdeccoFeeds(feeds)));
    } catch (err: any) {
      console.warn(`[Adecco] Flux non lus : ${err?.message || err}`);
    }
  }

  let emails: AlertEmail[];
  if (cli.files.length > 0) {
    emails = await readEmlFiles(cli.files);
  } else if (!mailboxConfigured()) {
    console.log("ℹ️ Boîte e-mail non configurée (secrets EMAIL_IMAP_USER / EMAIL_IMAP_PASSWORD absents).");
    emails = [];
  } else {
    emails = await fetchAlertEmails(cli.days, (from) => isHelloWorkEmail(from) || isAdzunaEmail(from) || isMeteojobEmail(from) || isFreeWorkEmail(from) || isIndeedEmail(from) || isFranceTravailEmail(from));
  }
  console.log(`[E-mails] ${emails.length} e-mail(s) d'alerte sur ${cli.files.length ? "les fichiers donnés" : `les ${cli.days} derniers jours`}.`);

  // Adzuna alerts follow the title rules of the Adzuna search (Settings > French sources > Adzuna).
  let adzunaRules: Parameters<typeof adzunaTitleRejection>[1] | null = null;
  if (emails.some((m) => isAdzunaEmail(m.from))) {
    try {
      adzunaRules = (await loadFrSourceSettings(createSupabaseStaticClient())).adzuna;
    } catch (err: any) {
      console.warn(`[Adzuna] Réglages illisibles, pas de filtre de titre : ${err?.message || err}`);
    }
  }

  const jobs: ScrapedJob[] = [];
  const seen = new Set<string>();
  if (feedJobs.length) {
    const known = await (async () => {
      try {
        const { data } = await createSupabaseStaticClient().from("jobs").select("job_id").in("job_id", feedJobs.map((j) => j.job_id));
        return new Set((data || []).map((d: any) => String(d.job_id)));
      } catch {
        return new Set<string>();
      }
    })();
    const fresh = feedJobs.filter((j) => !known.has(j.job_id));
    console.log(`[Adecco] ${feedJobs.length} offre(s) dans les flux, ${fresh.length} nouvelle(s).`);
    jobs.push(...fresh);
    fresh.forEach((j) => seen.add(j.job_id));
  }

  // The run is hourly and reads several days of e-mails: jobs already saved are skipped before
  // their job page is read, so the same pages are not fetched again every hour.
  const alreadySaved = async (jobIds: string[]): Promise<Set<string>> => {
    if (jobIds.length === 0) return new Set();
    try {
      const { data, error } = await createSupabaseStaticClient().from("jobs").select("job_id").in("job_id", jobIds);
      if (error) throw new Error(error.message);
      return new Set((data || []).map((d: any) => String(d.job_id)));
    } catch (err: any) {
      console.warn(`[E-mails] Offres déjà enregistrées illisibles, tout est traité : ${err?.message || err}`);
      return new Set();
    }
  };
  const keepNew = async <T,>(listed: T[], jobId: (j: T) => string, source: string): Promise<T[]> => {
    const known = await alreadySaved(listed.map(jobId));
    if (known.size) console.log(`[${source}] ${known.size} offre(s) déjà enregistrée(s), ignorée(s).`);
    return listed.filter((j) => !known.has(jobId(j)));
  };
  for (const mail of emails) {
    if (isAdzunaEmail(mail.from)) {
      const listed = parseAdzunaEmail(mail.html).filter((j) => !seen.has(`adzuna_${j.id}`));
      listed.forEach((j) => seen.add(`adzuna_${j.id}`));
      const kept = listed.filter((j) => {
        const reason = adzunaRules ? adzunaTitleRejection(j.title, adzunaRules) : null;
        if (reason) console.log(`  - Ignorée : ${j.title} (${reason})`);
        return !reason;
      });
      console.log(`[Adzuna] "${mail.subject}" (${mail.date?.toISOString().slice(0, 10) ?? "?"}) : ${listed.length} offre(s), ${kept.length} retenue(s).`);
      jobs.push(...adzunaEmailJobsToScraped(kept));
      continue;
    }
    if (isIndeedEmail(mail.from)) {
      const listed = parseIndeedEmail(mail.html).filter((j) => !seen.has(`indeed_${j.id}`));
      listed.forEach((j) => seen.add(`indeed_${j.id}`));
      console.log(`[Indeed] "${mail.subject.trim()}" (${mail.date?.toISOString().slice(0, 10) ?? "?"}) : ${listed.length} offre(s).`);
      jobs.push(...indeedEmailJobsToScraped(listed, mail.date));
      continue;
    }
    if (isFranceTravailEmail(mail.from)) {
      const listed = parseFranceTravailEmail(mail.html).filter((j) => !seen.has(`francetravail_${j.id}`));
      listed.forEach((j) => seen.add(`francetravail_${j.id}`));
      console.log(`[France Travail] "${mail.subject.trim()}" (${mail.date?.toISOString().slice(0, 10) ?? "?"}) : ${listed.length} offre(s).`);
      // Already saved: keep their first date (the e-mail date stands in for the publication date).
      const fresh = await keepNew(listed, (j) => `francetravail_${j.id}`, "France Travail");
      jobs.push(...franceTravailEmailJobsToScraped(fresh, mail.date));
      continue;
    }
    if (isFreeWorkEmail(mail.from)) {
      const listed = parseFreeWorkEmail(mail.html).filter((j) => !seen.has(`freework_${j.slug}`));
      listed.forEach((j) => seen.add(`freework_${j.slug}`));
      console.log(`[Free-Work] "${mail.subject.trim()}" (${mail.date?.toISOString().slice(0, 10) ?? "?"}) : ${listed.length} offre(s).`);
      const fresh = await keepNew(listed, (j) => `freework_${j.slug}`, "Free-Work");
      jobs.push(...(await freeWorkEmailJobsToScraped(fresh, { fetchPages: cli.fetchPages })));
      continue;
    }
    if (isMeteojobEmail(mail.from)) {
      const listed = parseMeteojobEmail(mail.html).filter((j) => !seen.has(`meteojob_${j.id}`));
      listed.forEach((j) => seen.add(`meteojob_${j.id}`));
      console.log(`[Meteojob] "${mail.subject.trim()}" (${mail.date?.toISOString().slice(0, 10) ?? "?"}) : ${listed.length} offre(s).`);
      const fresh = await keepNew(listed, (j) => `meteojob_${j.id}`, "Meteojob");
      jobs.push(...(await meteojobEmailJobsToScraped(fresh, { fetchPages: cli.fetchPages })));
      continue;
    }
    if (!isHelloWorkEmail(mail.from)) continue;
    // The welcome e-mail lists generic suggestions, not the person's alerts.
    if (/^\s*bienvenue\b/i.test(mail.subject)) {
      console.log(`[HelloWork] "${mail.subject}" : e-mail de bienvenue ignoré.`);
      continue;
    }
    const listed = parseHelloWorkEmail(mail.html).filter((j) => !seen.has(j.id));
    listed.forEach((j) => seen.add(j.id));
    console.log(`[HelloWork] "${mail.subject}" (${mail.date?.toISOString().slice(0, 10) ?? "?"}) : ${listed.length} offre(s).`);
    const fresh = await keepNew(listed, (j) => `hellowork_${j.id}`, "HelloWork");
    jobs.push(...(await helloWorkEmailJobsToScraped(fresh, { fetchPages: cli.fetchPages })));
  }

  let saved = 0;
  if (cli.dryRun) {
    jobs.forEach((j, i) =>
      console.log(
        `  ${i + 1}. [${j.job_id}] ${j.job_title} @ ${j.company ?? "-"} — ${j.location ?? "-"} | ` +
          `${j.salary_min ?? "?"}-${j.salary_max ?? "?"} ${j.salary_currency ?? ""}/${j.salary_period ?? "?"} | ` +
          `publiée ${j.posted_at?.slice(0, 10) ?? "?"} | description ${j.description?.length ?? 0} car.`
      )
    );
  } else if (jobs.length > 0) {
    saved = await saveJobsToSupabase(createSupabaseStaticClient(), jobs);
  }
  console.log(`Terminé. ${cli.dryRun ? `Dry-run : ${jobs.length} offre(s), rien d'enregistré.` : `${saved} nouvelle(s) offre(s) enregistrée(s).`}`);
  ctx?.setMetrics({ emails: emails.length, jobs_found: jobs.length, jobs_saved: saved, dry_run: cli.dryRun });
  ctx?.setSummary(cli.dryRun ? `Email alerts dry-run: ${jobs.length} job(s).` : `Email alerts: saved ${saved} new job(s).`);
}

async function main() {
  await withTelemetry({ workflowName: "Email Alerts (HelloWork, Adzuna, Meteojob, Free-Work, Indeed, France Travail)", workflowId: "scrape_jobs" }, async (ctx) => {
    await run(ctx);
  });
}

main().catch((err) => {
  console.error("Fatal error in e-mail alerts scraper:", err?.message || err);
  process.exit(1);
});
