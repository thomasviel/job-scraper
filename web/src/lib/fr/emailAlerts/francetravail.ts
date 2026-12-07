/**
 * Fork addition: France Travail job alert e-mails (nepasrepondre@offre.francetravail.fr,
 * "Vous avez reçu N nouvelles offres").
 *
 * Each job card is a link to candidat.francetravail.fr/offres/recherche/detail/<id> holding the
 * title, then "Company - " and "49 - Town"; below it the contract ("CDI", "Intérim"), the working
 * time, the first lines of the ad and "Offre n°<id>". Only the e-mail is read: the public job page
 * loads its text with JavaScript, and partner offers (numeric ids) have no text there at all.
 * The saved link is the job page without the e-mail's campaign parameters.
 */
import * as cheerio from "cheerio";
import type { ScrapedJob } from "@/lib/scraper/types";

export const FRANCE_TRAVAIL_PROVIDER = "francetravail";

export function isFranceTravailEmail(from: string): boolean {
  return /@(?:[\w-]+\.)*francetravail\.fr\b/i.test(from);
}

export interface FranceTravailEmailJob {
  /** France Travail offer id: "217GMBQ" (own offers) or "9518371" (partner sites). */
  id: string;
  title: string;
  company: string | null;
  /** As written in the e-mail: "44 - Juigné-des-Moutiers" (understood by the distance filter). */
  location: string | null;
  contract: string | null;
  workingTime: string | null;
  /** First lines of the ad, cut by France Travail ("..."). */
  excerpt: string | null;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const NOT_GIVEN = /^non renseign/i;

export function franceTravailJobId(href: string): string | null {
  try {
    const url = new URL(href);
    if (!/(^|\.)francetravail\.fr$/i.test(url.hostname)) return null;
    return url.pathname.match(/\/offres\/recherche\/detail\/([0-9A-Z]{6,10})\/?$/i)?.[1]?.toUpperCase() ?? null;
  } catch {
    return null;
  }
}

/** Lists the jobs of a France Travail alert e-mail (HTML body). */
export function parseFranceTravailEmail(html: string): FranceTravailEmailJob[] {
  const $ = cheerio.load(html);
  const jobs = new Map<string, FranceTravailEmailJob>();

  $("a[href]").each((_, a) => {
    const id = franceTravailJobId($(a).attr("href") || "");
    if (!id || jobs.has(id)) return;
    const head = $(a).children("span").first();
    const parts = head.children("span").toArray().map((s) => clean($(s).text()));
    // The title is the text of the outer span before the nested company and place spans.
    const title = clean(head.clone().children().remove().end().text());
    if (!title) return;
    // "Company - " then "49 - Town"; without a company name only the place is there.
    const isPlace = (t: string) => /^(?:\d{2}|2[AB]|97\d)\s*-\s*\S/i.test(t);
    const location = parts.find(isPlace) || null;
    const company = (parts.find((t) => t && !isPlace(t)) || "").replace(/\s*-\s*$/, "").trim() || null;

    // Contract, working time, excerpt: the table rows after the title row, up to "Offre n°".
    const card = $(a).closest("table");
    const icons = card.find("img[src*='/mailing/icon-']").toArray();
    const iconText = (name: string) => {
      const img = icons.find((i) => ($(i).attr("src") || "").includes(name));
      const t = img ? clean($(img).closest("tr").find("span").first().text()) : "";
      return t && !NOT_GIVEN.test(t) ? t : null;
    };
    const excerpt =
      card
        .find("p")
        .toArray()
        .map((p) => $(p).text().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim())
        .find((t) => t && !/^offre n°/i.test(t)) || null;

    jobs.set(id, { id, title, company, location, contract: iconText("icon-sm-edit"), workingTime: iconText("icon-sm-clock"), excerpt });
  });
  return [...jobs.values()];
}

/** Turns the jobs of one e-mail into jobs to save. `received` stands in for the publication date. */
export function franceTravailEmailJobsToScraped(listed: FranceTravailEmailJob[], received: Date | null): ScrapedJob[] {
  return listed.map((j) => ({
    job_id: `${FRANCE_TRAVAIL_PROVIDER}_${j.id}`,
    provider: FRANCE_TRAVAIL_PROVIDER,
    job_title: j.title,
    company: j.company,
    location: j.location,
    level: null,
    description: [
      [j.contract, j.workingTime].filter(Boolean).length ? `**${[j.contract, j.workingTime].filter(Boolean).join(" · ")}**` : null,
      j.excerpt,
      "Offre reçue par une alerte e-mail France Travail.",
      "_Début de l'annonce seulement : le texte complet est sur le lien de l'annonce._",
    ]
      .filter(Boolean)
      .join("\n\n"),
    // The alert lists offers published since the previous e-mail (one a day at most).
    posted_at: received ? received.toISOString() : null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    workplace_type: null,
    application_url: `https://candidat.francetravail.fr/offres/recherche/detail/${j.id}`,
  }));
}
