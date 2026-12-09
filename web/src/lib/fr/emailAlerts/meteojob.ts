/**
 * Fork addition: Meteojob job alert e-mails ("Alerte matching", built from the profile's wishes).
 *
 * Each job of the e-mail is a link holding the title and "Company • Contract • Town - Region".
 * The links carry an `auth=` token that logs into the person's Meteojob account: they are NEVER
 * opened and NEVER saved; only the job id is read from them. The full job is then read from its
 * public page (meteojob.com/jobs/<id>, allowed by robots.txt), which carries a schema.org
 * JobPosting; the e-mail data is the fallback when that page cannot be read.
 */
import * as cheerio from "cheerio";
import type { ScrapedJob } from "@/lib/scraper/types";
import { convertHtmlToMarkdown } from "@/lib/scraper/html-to-markdown";
import { toAmount } from "./hellowork";

export const METEOJOB_PROVIDER = "meteojob";

export function isMeteojobEmail(from: string): boolean {
  return /@(?:[\w-]+\.)*meteojob\.com\b/i.test(from);
}

/** One job as listed in the e-mail. */
export interface MeteojobEmailJob {
  id: string;
  title: string;
  company: string | null;
  contract: string | null;
  location: string | null;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** meteojob.com/jobs/<id>?... or meteojob.com/candidat/offres/offre-d-emploi-...-<id>?... */
export function meteojobJobId(href: string): string | null {
  if (!/^https?:\/\/(?:www\.)?meteojob\.com\//i.test(href)) return null;
  const path = href.split(/[?#]/)[0];
  return path.match(/\/jobs\/(\d{5,})$/)?.[1] ?? path.match(/\/candidat\/offres\/offre-d-emploi-[^/]*-(\d{5,})$/)?.[1] ?? null;
}

/**
 * Training-course ads mixed with the jobs: "Formations éligibles au CPF...", "BTS Gestion de la PME
 * (préparation à un diplôme de niveau 5)", "Secrétaire médicale (Formation certification
 * professionnelle)". The e-mail title can differ from the page's, so both are checked, with the text.
 */
/**
 * Some job pages give only the country ("France") as the place. The town from the alert e-mail is
 * then used, else the "Localisation : Bonneuil-sur-Marne (94)" line of the ad, so the distance
 * filter can still work.
 */
export function meteojobLocation(pageLocation?: string | null, emailLocation?: string | null, description?: string | null): string | null {
  const vague = (l?: string | null) => !l || /^france$/i.test(l.trim());
  if (!vague(pageLocation)) return pageLocation!;
  if (!vague(emailLocation)) return /\bfrance\b/i.test(emailLocation!) ? emailLocation! : `${emailLocation}, France`;
  const m = (description || "").match(/\b(?:localisation|lieu(?: de travail)?)\s*:?\**\s*:?\s*([A-ZÀ-Ý][\p{L}'’ -]+?)\s*\((\d{2}|2A|2B)\)/iu);
  if (m) return `${m[1].trim()} (${m[2]}), France`;
  return pageLocation || emailLocation || null;
}

export function isTrainingAd(title: string, description = ""): boolean {
  if (/^formations?\b|\(\s*formation\b|préparation à un diplôme|\bcertification professionnelle\b/i.test(title)) return true;
  return /financées? par (?:votre |le )?CPF|éligibles? au CPF|\bformation à distance\b|\bformez-vous\b/i.test(description);
}

/** Lists the jobs of a Meteojob alert e-mail (HTML body). */
export function parseMeteojobEmail(html: string): MeteojobEmailJob[] {
  const $ = cheerio.load(html);
  const jobs = new Map<string, MeteojobEmailJob>();

  $("a[href]").each((_, a) => {
    const id = meteojobJobId($(a).attr("href") || "");
    const title = clean($(a).find("strong").first().text());
    if (!id || !title || jobs.has(id) || isTrainingAd(title)) return;

    // "Recruteur anonyme • CDI • Segré-en-Anjou Bleu - Pays de la Loire"
    // "Groupe Lactalis • CDD • Mauges-sur-Loire (49) - Maine-et-Loire - Pays de la Loire (+ 1 localisation)"
    const line = clean($(a).find("font").last().text());
    const parts = line.split("•").map((p) => p.trim()).filter(Boolean);
    const company = parts.length > 1 ? parts[0] : null;
    const contract = parts.length > 2 ? parts[1] : null;
    const place = (parts.length ? parts[parts.length - 1] : "").replace(/\(\+\s*\d+\s+localisations?\)/i, "").trim();
    // First segment is the town; the following ones are the department and the region.
    const location = place.split(" - ")[0].trim() || null;

    jobs.set(id, { id, title, company, contract, location });
  });
  return [...jobs.values()];
}

function decodeEntities(s: string): string {
  return cheerio.load(`<i>${s}</i>`)("i").text();
}

const PERIODS: Record<string, string> = { YEAR: "year", MONTH: "month", WEEK: "week", DAY: "day", HOUR: "hour" };

/** Public job page, without any token: "gone" when removed, null when unreadable. */
export async function fetchMeteojobJobPage(id: string): Promise<Partial<ScrapedJob> | "gone" | null> {
  const url = `https://www.meteojob.com/jobs/${id}`;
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
      console.warn(`[Meteojob] Page ${id} : HTTP ${res.status}`);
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
      console.warn(`[Meteojob] Page ${id} : pas de données JobPosting (offre peut-être expirée).`);
      return null;
    }
    if (posting.validThrough && Date.parse(posting.validThrough) < Date.now()) return "gone";

    const address = ([] as any[]).concat(posting.jobLocation || [])[0]?.address;
    const city = address?.addressLocality ? decodeEntities(String(address.addressLocality)) : null;
    const dept = typeof address?.postalCode === "string" ? address.postalCode.slice(0, 2) : null;
    const salary = posting.baseSalary?.value;
    const industry = ([] as unknown[]).concat(posting.industry ?? []).map((v) => decodeEntities(String(v)).trim()).filter(Boolean);
    const description = posting.description ? convertHtmlToMarkdown(String(posting.description)) : null;
    return {
      job_title: posting.title ? decodeEntities(String(posting.title)) : undefined,
      company: posting.hiringOrganization?.name ? decodeEntities(String(posting.hiringOrganization.name)) : undefined,
      location: city ? (/^france$/i.test(city) ? "France" : `${city}${dept ? ` (${dept})` : ""}, France`) : undefined,
      description: industry.length && description ? `${description.trimEnd()}\n\n**Secteur :** ${industry.join(" • ")}` : description,
      posted_at: posting.datePosted || null,
      salary_min: toAmount(salary?.minValue ?? salary?.value),
      salary_max: toAmount(salary?.maxValue ?? salary?.value),
      salary_currency: salary ? posting.baseSalary?.currency || "EUR" : null,
      salary_period: PERIODS[String(salary?.unitText || "").toUpperCase()] || null,
    };
  } catch (err: any) {
    console.warn(`[Meteojob] Page ${id} illisible : ${err?.message || err}`);
    return null;
  }
}

/** Turns the jobs of one e-mail into jobs to save (reads each public job page). */
export async function meteojobEmailJobsToScraped(
  emailJobs: MeteojobEmailJob[],
  options: { fetchPages?: boolean } = {}
): Promise<ScrapedJob[]> {
  const out: ScrapedJob[] = [];
  for (const j of emailJobs) {
    const page = options.fetchPages === false ? null : await fetchMeteojobJobPage(j.id);
    if (page === "gone") {
      console.log(`[Meteojob] Offre ${j.id} expirée ou retirée, ignorée.`);
      continue;
    }
    if (page && isTrainingAd(page.job_title || "", page.description || "")) {
      console.log(`[Meteojob] Offre ${j.id} : publicité pour une formation, ignorée.`);
      continue;
    }
    out.push({
      job_id: `${METEOJOB_PROVIDER}_${j.id}`,
      provider: METEOJOB_PROVIDER,
      job_title: page?.job_title || j.title,
      company: page?.company || j.company,
      location: meteojobLocation(page?.location, j.location, page?.description),
      level: null,
      description:
        page?.description ||
        [
          [j.contract].filter(Boolean).map((c) => `**${c}**`).join(""),
          "Offre reçue par une alerte e-mail Meteojob.",
          "_Pas de texte d'annonce : le détail est sur le lien de l'annonce._",
        ]
          .filter(Boolean)
          .join("\n\n"),
      posted_at: page?.posted_at ?? null,
      salary_min: page?.salary_min ?? null,
      salary_max: page?.salary_max ?? null,
      salary_currency: page?.salary_currency ?? null,
      salary_period: page?.salary_period ?? null,
      workplace_type: null,
      // Never the e-mail link: it holds a login token for the person's account.
      application_url: `https://www.meteojob.com/jobs/${j.id}`,
    });
    if (options.fetchPages !== false) await new Promise((r) => setTimeout(r, 1500));
  }
  return out;
}
