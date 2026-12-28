/**
 * Fork addition: Adecco job search RSS feeds.
 *
 * Adecco has no e-mail alert for a search, but every search page of adecco.com offers an "RSS" feed
 * (feeds.adecco.com/api/v1/filterjobfeed?brand=adeccofr&...&jobTitle=...&jobLocation=...&radius=...).
 * Each <job> carries the full ad: title, town, postal code, salary, publication date and the
 * description in HTML. The feed URLs are saved in the French sources settings (adecco.feeds) and
 * read by the hourly e-mail alerts run.
 */
import * as cheerio from "cheerio";
import type { ScrapedJob } from "@/lib/scraper/types";
import { convertHtmlToMarkdown } from "@/lib/scraper/html-to-markdown";

export const ADECCO_PROVIDER = "adecco";
const FEED_PREFIX = "https://feeds.adecco.com/api/v1/filterjobfeed?";

/** True for an Adecco search feed URL (the only URLs this source ever fetches). */
export function isAdeccoFeedUrl(url: string): boolean {
  return url.startsWith(FEED_PREFIX) && /[?&]brand=adeccofr\b/.test(url);
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());

/** Jobs of one feed (XML text), oldest ones dropped. */
export function parseAdeccoFeed(xml: string, maxDaysOld = 30): ScrapedJob[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const minDate = Date.now() - maxDaysOld * 86400000;
  const jobs: ScrapedJob[] = [];
  $("job").each((_, el) => {
    const f = (tag: string) => $(el).children(tag).first().text().trim();
    const ref = f("jobOfferRef");
    const title = f("title");
    if (!ref || !title) return;
    const published = f("PublicationDate");
    if (published && Date.parse(published) < minDate) return;
    const town = f("Town");
    const postal = f("PostalCode");
    const dep = postal.slice(0, 2);
    const location = town ? `${titleCase(town)}${/^\d{2}$/.test(dep) ? ` (${dep})` : ""}` : null;
    const min = Number(f("SalaryMin")) || null;
    const max = Number(f("SalaryMax")) || null;
    const ref_ = min ?? max;
    const period = ref_ === null ? null : ref_ >= 1000 ? "year" : ref_ >= 300 ? "month" : "hour";
    const remote = f("RemoteJobFilter");
    jobs.push({
      job_id: `${ADECCO_PROVIDER}_${ref}`,
      company: "Adecco",
      job_title: title,
      level: null,
      location,
      description:
        [f("JobCategoryTitle") ? `**${f("JobCategoryTitle")}** (offre Adecco, intérim ou CDI intérimaire selon l'annonce)` : "", convertHtmlToMarkdown(f("description"))]
          .filter(Boolean)
          .join("\n\n") || null,
      provider: ADECCO_PROVIDER,
      posted_at: published || null,
      salary_min: min,
      salary_max: max && min && max < min ? null : max,
      salary_currency: min || max ? "EUR" : null,
      salary_period: period,
      workplace_type: remote === "1" ? "remote" : null,
      application_url: f("link") || null,
    });
  });
  return jobs;
}

/** Reads every feed; a feed that fails is skipped with a warning. Jobs are de-duplicated. */
export async function fetchAdeccoFeeds(urls: string[]): Promise<ScrapedJob[]> {
  const byId = new Map<string, ScrapedJob>();
  for (const url of urls.filter(isAdeccoFeedUrl)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { Accept: "application/rss+xml, application/xml" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const search = new URL(url).searchParams;
      // The feed searches the whole ad (an "assistant" search returns nurses): only jobs whose title
      // contains the searched words are kept, like the "Titre uniquement" box of the site.
      const words = norm(search.get("jobTitle") ?? "").split(" ").filter((w) => w.length > 2);
      const all = parseAdeccoFeed(await res.text());
      const jobs = all.filter((j) => words.every((w) => norm(j.job_title ?? "").includes(w)));
      console.log(`[Adecco] "${search.get("jobTitle") ?? ""}" autour de ${search.get("jobLocation") ?? "?"} : ${all.length} offre(s), ${jobs.length} avec ce titre.`);
      for (const j of jobs) if (!byId.has(j.job_id)) byId.set(j.job_id, j);
    } catch (err: any) {
      console.warn(`[Adecco] Flux illisible (${err?.message || err}) : ${url}`);
    }
  }
  return [...byId.values()];
}
