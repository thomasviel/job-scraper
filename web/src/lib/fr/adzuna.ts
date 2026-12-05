import type { ScrapedJob } from "../scraper/types";
import { ExistingJobsCache, isDuplicateJob } from "../scraper/supabase-utils";
import { normalizeLocationText } from "../setup/geoLocations";
import type { AdzunaContractType, AdzunaSettings } from "./config";

const ADZUNA_SEARCH_URL = "https://api.adzuna.com/v1/api/jobs/fr/search/1";

interface AdzunaJob {
  id?: string | number;
  title?: string;
  description?: string;
  created?: string;
  redirect_url?: string;
  contract_type?: string;
  contract_time?: string;
  salary_min?: number;
  salary_max?: number;
  salary_is_predicted?: string | number;
  company?: { display_name?: string };
  location?: { display_name?: string; area?: string[] };
}

interface AdzunaSearchResponse {
  count?: number;
  results?: AdzunaJob[];
}

export interface AdzunaRunResult {
  jobs: ScrapedJob[];
  stats: {
    total_available: number;
    returned: number;
    kept: number;
    skipped_duplicate: number;
    skipped_title_not_required: number;
    skipped_excluded_title: number;
    skipped_contract: number;
    skipped_part_time: number;
  };
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Splits configured keywords ("secrétaire comptable", "assistante") into unique OR words. */
export function buildWhatOr(keywords: string[]): string {
  const stop = new Set(["de", "du", "des", "la", "le", "les", "et", "en", "h", "f", "hf"]);
  const words = new Set<string>();
  for (const kw of keywords) {
    for (const w of kw.split(/[\s,/()]+/)) {
      const t = w.trim().toLowerCase();
      if (t.length > 1 && !stop.has(normalizeLocationText(t))) words.add(t);
    }
  }
  return Array.from(words).join(" ");
}

function contractOf(job: AdzunaJob): AdzunaContractType {
  if (job.contract_type === "permanent") return "permanent";
  if (job.contract_type === "contract") return "contract";
  return "unknown";
}

/**
 * Runs one Adzuna search (a single API call) and returns the offers that pass the configured
 * filters and are not already in the database.
 */
export async function fetchAdzunaJobs(
  settings: AdzunaSettings,
  credentials: { appId: string; appKey: string },
  dedupCache?: ExistingJobsCache | null
): Promise<AdzunaRunResult> {
  const whatOr = buildWhatOr(settings.keywords);
  if (!whatOr) throw new Error("Adzuna: no keywords configured.");

  const url = new URL(ADZUNA_SEARCH_URL);
  url.searchParams.set("app_id", credentials.appId);
  url.searchParams.set("app_key", credentials.appKey);
  url.searchParams.set("what_or", whatOr);
  if (settings.where) {
    url.searchParams.set("where", settings.where);
    url.searchParams.set("distance", String(settings.distance_km));
  }
  url.searchParams.set("results_per_page", String(settings.max_results));
  url.searchParams.set("max_days_old", String(settings.max_days_old));
  url.searchParams.set("sort_by", "date");

  console.log(
    `[Adzuna] Searching what_or="${whatOr}" where="${settings.where || "France"}" distance=${settings.distance_km}km max_days_old=${settings.max_days_old}`
  );

  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Adzuna API error HTTP ${res.status}: ${body}`);
  }
  const data = (await res.json()) as AdzunaSearchResponse;
  const results = Array.isArray(data.results) ? data.results : [];

  const excluded = settings.exclude_title_words.map((w) => normalizeLocationText(w)).filter(Boolean);
  const required = settings.required_title_words.map((w) => normalizeLocationText(w)).filter(Boolean);
  // Word-start match: "assistant" matches "Assistante", "secretaire" matches "Secrétaire".
  const titleHas = (normTitle: string, word: string) => normTitle.includes(` ${word}`);
  const stats: AdzunaRunResult["stats"] = {
    total_available: data.count ?? results.length,
    returned: results.length,
    kept: 0,
    skipped_duplicate: 0,
    skipped_title_not_required: 0,
    skipped_excluded_title: 0,
    skipped_contract: 0,
    skipped_part_time: 0,
  };
  const jobs: ScrapedJob[] = [];

  for (const item of results) {
    if (item.id === undefined || item.id === null || !item.title) continue;
    const title = stripHtml(item.title);
    const company = item.company?.display_name?.trim() || null;
    const jobId = `adzuna_${item.id}`;

    const normTitle = ` ${normalizeLocationText(title)} `;
    if (required.length > 0 && !required.some((w) => titleHas(normTitle, w))) {
      stats.skipped_title_not_required++;
      continue;
    }
    if (excluded.some((w) => titleHas(normTitle, w))) {
      stats.skipped_excluded_title++;
      continue;
    }
    if (!settings.contract_types.includes(contractOf(item))) {
      stats.skipped_contract++;
      continue;
    }
    if (settings.full_time_only && item.contract_time === "part_time") {
      stats.skipped_part_time++;
      continue;
    }
    if (isDuplicateJob(jobId, company, title, dedupCache)) {
      stats.skipped_duplicate++;
      continue;
    }

    const contractLabel =
      contractOf(item) === "permanent" ? "CDI" : contractOf(item) === "contract" ? "CDD / contrat" : null;
    const timeLabel =
      item.contract_time === "full_time" ? "temps plein" : item.contract_time === "part_time" ? "temps partiel" : null;
    const header = [contractLabel, timeLabel].filter(Boolean).join(" · ");
    const snippet = stripHtml(item.description || "");
    const predicted = String(item.salary_is_predicted ?? "0") === "1";

    jobs.push({
      job_id: jobId,
      company,
      job_title: title,
      level: null,
      location: item.location?.display_name?.trim() || null,
      description: [
        header ? `**${header}**` : null,
        snippet,
        "_Source : Adzuna (extrait de l'annonce ; texte complet sur le lien de candidature)._",
      ]
        .filter(Boolean)
        .join("\n\n"),
      provider: "adzuna",
      posted_at: item.created || null,
      // Yearly amounts; Adzuna sometimes sends placeholders such as 1: ignored below 1 000.
      salary_min: !predicted && (item.salary_min ?? 0) >= 1000 ? Math.round(item.salary_min!) : null,
      salary_max: !predicted && (item.salary_max ?? 0) >= 1000 ? Math.round(item.salary_max!) : null,
      salary_currency: !predicted && ((item.salary_min ?? 0) >= 1000 || (item.salary_max ?? 0) >= 1000) ? "EUR" : null,
      salary_period: !predicted && ((item.salary_min ?? 0) >= 1000 || (item.salary_max ?? 0) >= 1000) ? "year" : null,
      workplace_type: null,
      application_url: item.redirect_url || null,
    });
  }

  stats.kept = jobs.length;
  return { jobs, stats };
}
