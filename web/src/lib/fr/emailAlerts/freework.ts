/**
 * Fork addition: Free-Work job alert e-mails ("N offres matchant avec vos critères").
 *
 * Each job is a list item: "<b>Title - <span>CDI</span></b><br>40k-45k € - Toulouse, Occitanie".
 * The same job can appear under several of the person's alerts. The job links are public pages
 * (free-work.com/fr/tech-it/job-mission/<category>/<slug>, allowed by robots.txt), read for the
 * full schema.org JobPosting. The signed api.free-work.com/availability/... links of the e-mail
 * turn alerts off: they are NEVER opened.
 */
import * as cheerio from "cheerio";
import type { ScrapedJob } from "@/lib/scraper/types";
import { convertHtmlToMarkdown } from "@/lib/scraper/html-to-markdown";
import { toAmount } from "./hellowork";

export const FREEWORK_PROVIDER = "freework";

export function isFreeWorkEmail(from: string): boolean {
  return /@(?:[\w-]+\.)*free-work\.com\b/i.test(from);
}

/** One job as listed in the e-mail. */
export interface FreeWorkEmailJob {
  /** Last segment of the job URL, e.g. "administrateur-hpc-developpeur-c-python-f-h". */
  slug: string;
  url: string;
  title: string;
  contract: string | null;
  salary: string | null;
  location: string | null;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Public job page URL without its tracking parameters, or null when the link is not a job. */
export function freeWorkJobUrl(href: string): string | null {
  const m = href.match(/^https:\/\/www\.free-work\.com\/(fr|en)\/tech-it\/job-mission\/([a-z0-9-]+)\/([a-z0-9-]+)(?:[?#]|$)/i);
  return m ? `https://www.free-work.com/${m[1]}/tech-it/job-mission/${m[2]}/${m[3]}` : null;
}

/** Lists the jobs of a Free-Work alert e-mail (HTML body). */
export function parseFreeWorkEmail(html: string): FreeWorkEmailJob[] {
  const $ = cheerio.load(html);
  const jobs = new Map<string, FreeWorkEmailJob>();

  $("a[href]").each((_, a) => {
    const url = freeWorkJobUrl($(a).attr("href") || "");
    if (!url) return;
    const slug = url.split("/").pop()!;
    if (jobs.has(slug)) return;

    const bold = $(a).find("b").first();
    if (!bold.length) return;
    const contract = clean(bold.find("span").text()) || null;
    const title = clean(bold.clone().find("span").remove().end().text()).replace(/\s*-\s*$/, "");
    if (!title) return;

    // "40k-45k € - Toulouse, Occitanie" / "50k-65k € - 31000, Toulouse, Occitanie" / "Toulouse, Occitanie"
    const html2 = $(a).html() || "";
    const second = clean(cheerio.load(`<i>${html2.split(/<br\s*\/?>/i).slice(1).join(" ")}</i>`)("i").text());
    const parts = second.split(" - ").map((p) => p.trim()).filter(Boolean);
    const salary = parts.length > 1 && /€|\d+k/i.test(parts[0]) ? parts.shift()! : null;
    const location = parts.join(" - ").replace(/^\d{5},\s*/, "").trim() || null;

    jobs.set(slug, { slug, url, title, contract, salary, location });
  });
  return [...jobs.values()];
}

/** "40k-45k €" -> { min: 40000, max: 45000 } (yearly); "450 €/j" -> daily. */
export function parseFreeWorkSalary(text: string | null): { min: number | null; max: number | null; period: string | null } {
  if (!text) return { min: null, max: null, period: null };
  const nums = (text.match(/\d+(?:[.,]\d+)?\s*k?/gi) || []).map((n) => {
    const v = Number(n.replace(/k/i, "").replace(",", ".").trim());
    return /k/i.test(n) ? v * 1000 : v;
  });
  const period = /\/\s*j|jour|day/i.test(text) ? "day" : /\/\s*h|heure|hour/i.test(text) ? "hour" : /mois|month/i.test(text) ? "month" : "year";
  return { min: nums[0] ?? null, max: nums[1] ?? nums[0] ?? null, period: nums.length ? period : null };
}

function decodeEntities(s: string): string {
  return cheerio.load(`<i>${s}</i>`)("i").text();
}

const PERIODS: Record<string, string> = { YEAR: "year", MONTH: "month", WEEK: "week", DAY: "day", HOUR: "hour" };

/** Public job page: "gone" when removed or expired, null when unreadable. */
export async function fetchFreeWorkJobPage(url: string): Promise<Partial<ScrapedJob> | "gone" | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        "Accept-Language": "fr-FR,fr;q=0.9",
      },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    // An expired job redirects to the search page: /fr/tech-it/jobs?expire=1&query=...
    if (/[?&]expire=1\b/.test(res.url) || !/\/job-mission\//.test(res.url)) return "gone";
    if (!res.ok) {
      console.warn(`[Free-Work] Page ${url} : HTTP ${res.status}`);
      return null;
    }
    const $ = cheerio.load(await res.text());
    let posting: any = null;
    $('script[type="application/ld+json"]').each((_, s) => {
      if (posting) return;
      try {
        const data = JSON.parse($(s).text());
        const items = Array.isArray(data) ? data : data?.["@graph"] || [data];
        posting = items.find((it: any) => it?.["@type"] === "JobPosting") || null;
      } catch {
        /* other JSON-LD block */
      }
    });
    if (!posting) {
      console.warn(`[Free-Work] Page ${url} : pas de données JobPosting.`);
      return null;
    }
    if (posting.validThrough && Date.parse(posting.validThrough) < Date.now()) return "gone";

    const address = ([] as any[]).concat(posting.jobLocation || [])[0]?.address;
    const city = address?.addressLocality ? decodeEntities(String(address.addressLocality)) : null;
    const dept = typeof address?.postalCode === "string" ? address.postalCode.slice(0, 2) : null;
    const salary = posting.baseSalary?.value;
    return {
      job_title: posting.title ? decodeEntities(String(posting.title)) : undefined,
      company: posting.hiringOrganization?.name ? decodeEntities(String(posting.hiringOrganization.name)) : undefined,
      location: city ? `${city}${dept ? ` (${dept})` : ""}, France` : undefined,
      description: posting.description ? convertHtmlToMarkdown(String(posting.description)) : null,
      posted_at: posting.datePosted || null,
      salary_min: toAmount(salary?.minValue ?? salary?.value),
      salary_max: toAmount(salary?.maxValue ?? salary?.value),
      salary_currency: salary ? posting.baseSalary?.currency || "EUR" : null,
      salary_period: PERIODS[String(salary?.unitText || "").toUpperCase()] || null,
      // TELECOMMUTE only says that some remote work is possible, not that the job is fully remote.
      workplace_type: posting.jobLocationType === "TELECOMMUTE" ? "hybrid" : null,
    };
  } catch (err: any) {
    console.warn(`[Free-Work] Page ${url} illisible : ${err?.message || err}`);
    return null;
  }
}

/** Turns the jobs of one e-mail into jobs to save (reads each public job page). */
export async function freeWorkEmailJobsToScraped(
  emailJobs: FreeWorkEmailJob[],
  options: { fetchPages?: boolean } = {}
): Promise<ScrapedJob[]> {
  const out: ScrapedJob[] = [];
  for (const j of emailJobs) {
    const page = options.fetchPages === false ? null : await fetchFreeWorkJobPage(j.url);
    if (page === "gone") {
      console.log(`[Free-Work] Offre ${j.slug} expirée ou retirée, ignorée.`);
      continue;
    }
    const s = parseFreeWorkSalary(j.salary);
    out.push({
      job_id: `${FREEWORK_PROVIDER}_${j.slug}`,
      provider: FREEWORK_PROVIDER,
      job_title: page?.job_title || j.title,
      company: page?.company ?? null,
      location: page?.location || (j.location ? `${j.location}, France` : null),
      level: null,
      description:
        page?.description ||
        [
          [j.contract, j.salary].filter(Boolean).map((c) => `**${c}**`).join(" · "),
          "Offre reçue par une alerte e-mail Free-Work.",
          "_Pas de texte d'annonce : le détail est sur le lien de l'annonce._",
        ]
          .filter(Boolean)
          .join("\n\n"),
      posted_at: page?.posted_at ?? null,
      salary_min: page?.salary_min ?? s.min,
      salary_max: page?.salary_max ?? s.max,
      salary_currency: page?.salary_currency ?? (s.min ? "EUR" : null),
      salary_period: page?.salary_period ?? s.period,
      workplace_type: page?.workplace_type ?? null,
      application_url: j.url,
    });
    if (options.fetchPages !== false) await new Promise((r) => setTimeout(r, 1500));
  }
  return out;
}
