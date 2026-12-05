/**
 * Fork addition: HelloWork job alert / recommendation e-mails.
 *
 * The e-mail only holds the title, company, location, contract and salary of each job, behind
 * tracking links (emails.hellowork.com/clic/...). Those links are NEVER opened (opening one tells
 * HelloWork and the footer one unsubscribes): their last path segment is base64 of
 * "<mailbox address>🪢<destination URL>", decoded locally to get the job id. The full job is then
 * read from its public page (hellowork.com/fr-fr/emplois/<id>.html), which carries a schema.org
 * JobPosting; the e-mail data is the fallback when that page cannot be read.
 */
import * as cheerio from "cheerio";
import type { ScrapedJob } from "@/lib/scraper/types";
import { convertHtmlToMarkdown } from "@/lib/scraper/html-to-markdown";

export const HELLOWORK_PROVIDER = "hellowork";

export function isHelloWorkEmail(from: string): boolean {
  return /@(?:[\w-]+\.)*hellowork\.com\b/i.test(from);
}

/** One job as listed in the e-mail. */
export interface HelloWorkEmailJob {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  contract: string | null;
  salary: string | null;
}

/** Destination URL hidden in a HelloWork tracking link, or the link itself when it is not one. */
export function decodeHelloWorkLink(href: string): string {
  const m = href.match(/^https?:\/\/emails\.hellowork\.com\/clic\/(?:[^/]+\/){3}([A-Za-z0-9_-]+)/);
  if (!m) return href;
  try {
    const decoded = Buffer.from(m[1], "base64url").toString("utf8");
    const at = decoded.indexOf("http");
    return at >= 0 ? decoded.slice(at) : href;
  } catch {
    return href;
  }
}

function jobIdFromUrl(url: string): string | null {
  return url.match(/hellowork\.com\/[a-z-]+\/emplois\/(\d+)\.html/)?.[1] ?? null;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Lists the jobs of a HelloWork e-mail (HTML body). */
export function parseHelloWorkEmail(html: string): HelloWorkEmailJob[] {
  const $ = cheerio.load(html);
  const jobs = new Map<string, HelloWorkEmailJob>();

  $("a[href]").each((_, a) => {
    const id = jobIdFromUrl(decodeHelloWorkLink($(a).attr("href") || ""));
    const title = clean($(a).text());
    // The job title link; the "Voir l'offre" button points to the same job.
    if (!id || !title || /^voir l.offre$/i.test(title) || jobs.has(id)) return;

    // The job card: the closest table that holds the title link and its tags.
    // It must list this job only, so the tags of two jobs are never mixed.
    const jobIdsIn = (t: any) =>
      new Set(
        $(t)
          .find("a[href]")
          .map((_, l) => jobIdFromUrl(decodeHelloWorkLink($(l).attr("href") || "")))
          .get()
          .filter(Boolean)
      );
    const card = $(a)
      .parents("table")
      .filter((_, t) => $(t).find(".bg-dark-tags").length > 0 && jobIdsIn(t).size === 1)
      .first();
    const scope = card.length ? card : $(a).closest("table");
    const tags = scope.find(".bg-dark-tags").map((_, t) => clean($(t).text())).get().filter(Boolean);
    const company =
      scope
        .find("td.dark-style-color")
        .map((_, td) => clean($(td).text()))
        .get()
        .find((t) => t && t !== title) || null;

    jobs.set(id, {
      id,
      title,
      company,
      location: tags.find((t) => /\b\d{2,3}\b$|\bfrance\b|télétravail|remote/i.test(t)) ?? tags[0] ?? null,
      contract: tags.find((t) => /^(cdi|cdd|intérim|interim|stage|alternance|freelance|indépendant)\b/i.test(t)) ?? null,
      salary: tags.find((t) => /€|eur/i.test(t)) ?? null,
    });
  });

  return [...jobs.values()];
}

/** "40 000 - 45 000 € / an" -> { min: 40000, max: 45000, period: "year" } */
export function parseHelloWorkSalary(text: string | null): { min: number | null; max: number | null; period: string | null } {
  if (!text) return { min: null, max: null, period: null };
  const nums = (text.match(/\d[\d\s  .,]*/g) || [])
    .map((n) => Number(n.replace(/[\s  ]/g, "").replace(",", ".")))
    .filter((n) => Number.isFinite(n) && n > 0);
  const period = /\/\s*an|annuel/i.test(text) ? "year" : /\/\s*mois|mensuel/i.test(text) ? "month" : /heure|\/\s*h\b/i.test(text) ? "hour" : null;
  return { min: nums[0] ?? null, max: nums[1] ?? nums[0] ?? null, period };
}

function decodeEntities(s: string): string {
  return cheerio.load(`<i>${s}</i>`)("i").text();
}

/**
 * 45000, "45000", "40 000,00", "40 000 €", "1.234,56" -> number; anything else -> null.
 * The salary columns are numeric: one text value makes the whole batch fail to save.
 */
export function toAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const digits = v
    .replace(/[^\d,.]/g, "") // spaces, currency
    .replace(/[.,](\d{3})(?=[.,]|$)/g, "$1") // thousands separators
    .replace(",", ".");
  const n = Number(digits);
  return digits && Number.isFinite(n) && n > 0 ? n : null;
}

const PERIODS: Record<string, string> = { YEAR: "year", MONTH: "month", WEEK: "week", DAY: "day", HOUR: "hour" };

/**
 * Reads the public job page: "gone" when the job was removed, null when the page cannot be read
 * (the e-mail data is then used).
 */
/**
 * HelloWork gives the company's sector in the JobPosting data ("industry": ["Secteur informatique", "ESN"]),
 * outside the ad text. It is added as a last line of the description so that the company exclusion
 * ("ESN" in Settings > French sources) and the AI scoring see it.
 */
export function helloWorkSectorLine(industry: unknown): string | null {
  const parts = ([] as unknown[]).concat(industry ?? []).map((v) => decodeEntities(String(v)).trim()).filter(Boolean);
  return parts.length ? `**Secteur :** ${parts.join(" • ")}` : null;
}

function withSector(description: string | null, industry: unknown): string | null {
  const line = helloWorkSectorLine(industry);
  if (!line) return description;
  return description ? `${description.trimEnd()}\n\n${line}` : line;
}

/** Reads only the sector of a HelloWork job page (for jobs saved before it was collected). */
export async function fetchHelloWorkSector(id: string): Promise<string | null> {
  try {
    const res = await fetch(`https://www.hellowork.com/fr-fr/emplois/${id}.html`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        "Accept-Language": "fr-FR,fr;q=0.9",
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const $ = cheerio.load(await res.text());
    let line: string | null = null;
    $('script[type="application/ld+json"]').each((_, s) => {
      if (line) return;
      try {
        const data = JSON.parse($(s).text());
        const items = Array.isArray(data) ? data : data?.["@graph"] || [data];
        const posting = items.find((it: any) => it?.["@type"] === "JobPosting");
        if (posting) line = helloWorkSectorLine(posting.industry);
      } catch {
        /* other JSON-LD block */
      }
    });
    return line;
  } catch {
    return null;
  }
}

export async function fetchHelloWorkJobPage(id: string): Promise<Partial<ScrapedJob> | "gone" | null> {
  const url = `https://www.hellowork.com/fr-fr/emplois/${id}.html`;
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        "Accept-Language": "fr-FR,fr;q=0.9",
      },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    if (!res.ok) {
      console.warn(`[HelloWork] Page ${id} : HTTP ${res.status}`);
      return null;
    }
    const $ = cheerio.load(await res.text());
    let posting: any = null;
    $("script").each((_, s) => {
      const type = decodeEntities($(s).attr("type") || "");
      if (posting || type !== "application/ld+json") return;
      try {
        const data = JSON.parse($(s).text());
        const items = Array.isArray(data) ? data : data?.["@graph"] || [data];
        posting = items.find((it: any) => it?.["@type"] === "JobPosting") || null;
      } catch {
        /* other JSON-LD block */
      }
    });
    if (!posting) {
      console.warn(`[HelloWork] Page ${id} : pas de données JobPosting.`);
      return null;
    }

    const address = [].concat(posting.jobLocation || [])[0] as any;
    const city = address?.address?.addressLocality;
    const region = address?.address?.postalCode?.slice(0, 2);
    const salary = posting.baseSalary?.value;
    // TELECOMMUTE is set for "2 jours de télétravail" too: partial remote, not fully remote.
    const remote = posting.jobLocationType === "TELECOMMUTE";
    return {
      job_title: posting.title ? decodeEntities(String(posting.title)) : undefined,
      company: posting.hiringOrganization?.name ? decodeEntities(String(posting.hiringOrganization.name)) : undefined,
      location: city ? `${city}${region ? ` (${region})` : ""}, France` : undefined,
      description: withSector(posting.description ? convertHtmlToMarkdown(String(posting.description)) : null, posting.industry),
      posted_at: posting.datePosted || null,
      salary_min: toAmount(salary?.minValue ?? salary?.value),
      salary_max: toAmount(salary?.maxValue ?? salary?.value),
      salary_currency: posting.baseSalary?.currency || null,
      salary_period: PERIODS[String(salary?.unitText || "").toUpperCase()] || null,
      workplace_type: remote ? "hybrid" : null,
      application_url: url,
    };
  } catch (err: any) {
    console.warn(`[HelloWork] Page ${id} illisible : ${err?.message || err}`);
    return null;
  }
}

/** Turns the jobs of one e-mail into jobs to save (reads each job page). */
export async function helloWorkEmailJobsToScraped(
  emailJobs: HelloWorkEmailJob[],
  options: { fetchPages?: boolean } = {}
): Promise<ScrapedJob[]> {
  const out: ScrapedJob[] = [];
  for (const j of emailJobs) {
    const page = options.fetchPages === false ? null : await fetchHelloWorkJobPage(j.id);
    if (page === "gone") {
      console.log(`[HelloWork] Offre ${j.id} déjà retirée, ignorée.`);
      continue;
    }
    const s = parseHelloWorkSalary(j.salary);
    out.push({
      job_id: `${HELLOWORK_PROVIDER}_${j.id}`,
      provider: HELLOWORK_PROVIDER,
      job_title: page?.job_title || j.title,
      company: page?.company || j.company,
      location: page?.location || (j.location ? `${j.location}, France` : null),
      level: null,
      description:
        page?.description ||
        [`${j.title}${j.company ? ` — ${j.company}` : ""}`, j.location, j.contract, j.salary].filter(Boolean).join("\n\n"),
      posted_at: page?.posted_at ?? null,
      salary_min: page?.salary_min ?? s.min,
      salary_max: page?.salary_max ?? s.max,
      salary_currency: page?.salary_currency ?? (s.min ? "EUR" : null),
      salary_period: page?.salary_period ?? s.period,
      workplace_type: page?.workplace_type ?? null,
      application_url: `https://www.hellowork.com/fr-fr/emplois/${j.id}.html`,
    });
    if (options.fetchPages !== false) await new Promise((r) => setTimeout(r, 1500));
  }
  return out;
}
