/**
 * Fork addition: Adzuna job alert e-mails (adzuna.fr > "Créer une alerte").
 *
 * Each job of the e-mail has a title, labels ("TÉLÉTRAVAIL"...) and "Company - Town", behind a
 * tracking link (adzuna.fr/land/ad/<id>?..., or adzuna.fr/search?...&topdoc_id=<id>). That link is
 * NEVER opened: only the job id is read from it. The id is the one of the Adzuna API, so a job seen by both is saved once (adzuna_<id>).
 * The job page (adzuna.fr/details/<id>) refuses automated reads, so these jobs have no description:
 * the saved link lets the person read the ad.
 *
 * The same title rules as the Adzuna API search apply (Settings > French sources > Adzuna:
 * required and excluded title words), since alerts also list unrelated jobs ("Aide à domicile" for
 * an "aide comptable" alert).
 */
import * as cheerio from "cheerio";
import type { ScrapedJob } from "@/lib/scraper/types";
import type { AdzunaSettings } from "../config";
import { normalizeLocationText } from "@/lib/setup/geoLocations";

export function isAdzunaEmail(from: string): boolean {
  return /@(?:[\w-]+\.)*adzuna\.(?:fr|com|co\.uk)\b/i.test(from);
}

/** One job as listed in the e-mail. */
export interface AdzunaEmailJob {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  labels: string[];
  /** Salary as written in the e-mail ("De 12.51 à 13.5 € (Euros) par heure"), when given. */
  salary: string | null;
  /** Job board the ad comes from (partner logo), e.g. "Meteojob". */
  board: string | null;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Job id of a link: adzuna.fr/land/ad/<id>?..., or a search link carrying it in topdoc_id
 * (adzuna.fr/search?q=...&topdoc_id=<id>, used by some alerts for the listed jobs).
 */
function jobIdFromHref(href: string): string | null {
  return (
    href.match(/adzuna\.[a-z.]+\/(?:land\/ad|details)\/(\d+)/)?.[1] ??
    (/adzuna\.[a-z.]+\/search\?/.test(href) ? href.match(/[?&]topdoc_id=(\d+)/)?.[1] : undefined) ??
    null
  );
}

/** Lists the jobs of an Adzuna alert e-mail (HTML body). */
export function parseAdzunaEmail(html: string): AdzunaEmailJob[] {
  const $ = cheerio.load(html);
  const jobs = new Map<string, AdzunaEmailJob>();

  $("h2 a[href]").each((_, a) => {
    const id = jobIdFromHref($(a).attr("href") || "");
    const title = clean($(a).text());
    if (!id || !title || jobs.has(id)) return;

    const cell = $(a).closest("td");
    const labels = cell
      .find("table span")
      .map((__, s) => clean($(s).text()))
      .get()
      .filter((l) => l && !/meilleur emploi correspondant|^nouveau$|candidature simplifi/i.test(l));
    // "Company - Town[, 49220, France, 49220][ - 13.5 - 13.5 € (Euros) par heure ...]": the text
    // before the "Voir l'annonce" link. Company names may hold " - " too ("WINSEARCH - NANTES AEC").
    const line = clean(
      (cell.find("p").first().html() || "")
        .split(/<br\s*\/?>/i)[0]
        .replace(/<[^>]+>/g, " ")
    );
    const parts = cheerio.load(`<p>${line}</p>`)("p").text().trim().split(" - ");
    // Salary: "13.5 - 13.5 € (Euros) par heure", "37 000,00 - 42 000,00 EUR", "425 eur per day",
    // "35000 Euros par an", "A négocier".
    // Also "35000 Euros par an" and "A négocier" (no amount): otherwise taken for the town.
    const isMoney = (p: string) =>
      /^[\d\s.,]+$/.test(p.trim()) || /€|\beur(?:os?)?\b/i.test(p) || /^[àa] n[ée]gocier$/i.test(p.trim());
    // "Capgemini - 31 - Haute-Garonne - De 40000.0 à 60000.0 EUR par an": "31" is the department.
    const isDepartment = (i: number) => /^\s*(?:\d{2,3}|2[AB])\s*$/i.test(parts[i]) && i + 1 < parts.length && !isMoney(parts[i + 1]);
    const salaryAt = parts.findIndex((p, i) => i > 0 && isMoney(p) && !isDepartment(i));
    const salaryParts = salaryAt > 0 ? parts.splice(salaryAt) : [];
    const PER: Record<string, string> = { hour: "heure", day: "jour", month: "mois", year: "an", annum: "an" };
    const salaryText = salaryParts.some((p) => /€/.test(p))
      ? salaryParts.find((p) => /€/.test(p))!
      : salaryParts.join(" - ");
    const salary =
      salaryText
        // "13.5 € (Euros) par heure eur per hour": the English unit is dropped when € is already there.
        .replace(/\s*eur per (\w+)\s*$/i, (_, u: string) => (/€/.test(salaryText) ? "" : ` € par ${PER[u.toLowerCase()] ?? u}`))
        .replace(/\s*\(Euros\)/i, "")
        .replace(/\s*\bEUR\b\s*$/, " €")
        .replace(/\s+/g, " ")
        .trim() || null;
    let rawLocation = parts.length > 1 ? parts.pop()!.trim() : parts.pop()?.trim() || "";
    // "31 - Haute-Garonne" -> "Haute-Garonne (31)"
    if (parts.length > 1 && /^\s*(?:\d{2,3}|2[AB])\s*$/i.test(parts[parts.length - 1])) {
      rawLocation = `${rawLocation} (${parts.pop()!.trim()})`;
    }
    // When Adzuna does not know the employer it writes the contract type in its place ("Stage - Rennes").
    const companyText = parts.join(" - ").trim();
    const company = companyText && !/^(stage|cdi|cdd|int[ée]rim|alternance|apprentissage|freelance|ind[ée]pendant)$/i.test(companyText) ? companyText : null;
    // "Le Lion-d'Angers, 49220, France, 49220" -> "Le Lion-d'Angers (49)"
    const postcode = rawLocation.match(/\b(\d{5})\b/)?.[1];
    const town = rawLocation.split(",")[0].trim();
    const location = (postcode ? `${town} (${postcode.slice(0, 2)})` : rawLocation) || null;
    const board = cell.next("td").find("img[alt]").attr("alt")?.trim() || null;

    jobs.set(id, { id, title, company, location, labels, salary, board });
  });
  return [...jobs.values()];
}

/** Title rules of the Adzuna settings: null when kept, else the reason. */
export function adzunaTitleRejection(title: string, settings: Pick<AdzunaSettings, "required_title_words" | "exclude_title_words">): string | null {
  const norm = ` ${normalizeLocationText(title)} `;
  const has = (w: string) => norm.includes(` ${w}`);
  const required = settings.required_title_words.map((w) => normalizeLocationText(w)).filter(Boolean);
  const excluded = settings.exclude_title_words.map((w) => normalizeLocationText(w)).filter(Boolean);
  if (required.length > 0 && !required.some(has)) return "no required title word";
  const hit = excluded.find(has);
  return hit ? `excluded title word "${hit}"` : null;
}

export function adzunaEmailJobsToScraped(listed: AdzunaEmailJob[]): ScrapedJob[] {
  return listed.map((j) => ({
    job_id: `adzuna_${j.id}`,
    company: j.company,
    job_title: j.title,
    level: null,
    location: j.location,
    description: [
      j.labels.length ? `**${j.labels.map((l) => l.charAt(0) + l.slice(1).toLowerCase()).join(" · ")}** (selon Adzuna)` : null,
      j.salary ? `Salaire : ${j.salary}` : null,
      `Offre reçue par une alerte e-mail Adzuna${j.board ? `, publiée sur ${j.board}` : ""}.`,
      "_Pas de texte d'annonce dans l'e-mail : le détail est sur le lien de l'annonce._",
    ]
      .filter(Boolean)
      .join("\n\n"),
    provider: "adzuna",
    posted_at: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    // Adzuna's "Télétravail" label is often partial remote: not trusted as fully remote.
    workplace_type: null,
    application_url: `https://www.adzuna.fr/details/${j.id}`,
  }));
}
