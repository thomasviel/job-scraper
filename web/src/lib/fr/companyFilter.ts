/**
 * Fork addition: hide jobs from excluded companies (ESN / IT consulting firms by default).
 *
 * Called by saveJobsToSupabase for every source (LinkedIn, Adzuna, RemoteOK, ATS boards...).
 * Matching jobs are still saved, but as is_interested = false: they never show in the lists,
 * the scorer skips them (no AI quota spent), and the scrapers' duplicate check stops them from
 * being fetched again on the next run. Setting: Settings > Search > French sources.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFrSourceSettings, type CompanyExclusionSettings } from "./config";

interface JobLike {
  job_id: string | number;
  company?: string | null;
  description?: string | null;
}

function normalize(value: string): string {
  return ` ${value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** Returns the reason a job is excluded ("company: Alten", "description: ESN"), or null. */
/**
 * True when the normalized text contains the word, other than in a negation: "0% d'ESN",
 * "pas d'ESN", "hors ESN", "sans ESN", "aucune ESN", "nous ne sommes pas une ESN".
 */
function mentionedPositively(text: string, word: string): boolean {
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    const before = text.slice(Math.max(0, i - 25), i + 1);
    if (!/ (0|0 d|0 de|pas d|pas de|pas une|pas un|hors|sans|aucune|aucun|ni|non|no|not an?) $/.test(before)) return true;
  }
  return false;
}

export function buildCompanyExclusion(settings: CompanyExclusionSettings) {
  const companies = settings.excluded_companies.map((c) => [c, normalize(c)] as const).filter(([, n]) => n.trim());
  const words = settings.excluded_description_words.map((w) => [w, normalize(w)] as const).filter(([, n]) => n.trim());
  return (job: JobLike): string | null => {
    if (!settings.enabled) return null;
    const company = normalize(job.company || "");
    const byCompany = companies.find(([, n]) => company.includes(n));
    if (byCompany) return `company: ${byCompany[0]}`;
    const description = normalize(job.description || "");
    const byWord = words.find(([, n]) => mentionedPositively(description, n));
    if (byWord) return `description: ${byWord[0]}`;
    return null;
  };
}

/** Marks newly inserted jobs from excluded companies as not interested. Never throws. */
export async function hideExcludedCompanyJobs(
  supabase: SupabaseClient,
  insertedIds: string[],
  jobs: JobLike[]
): Promise<void> {
  if (insertedIds.length === 0) return;
  try {
    const settings = (await loadFrSourceSettings(supabase)).companies;
    if (!settings.enabled) return;
    const isExcluded = buildCompanyExclusion(settings);
    const inserted = new Set(insertedIds);
    const hits = jobs
      .filter((j) => inserted.has(String(j.job_id)))
      .map((j) => ({ id: String(j.job_id), company: j.company, reason: isExcluded(j) }))
      .filter((h) => h.reason);
    if (hits.length === 0) return;

    const { error } = await supabase
      .from("jobs")
      .update({ is_interested: false })
      .in("job_id", hits.map((h) => h.id))
      .is("is_interested", null);
    if (error) throw new Error(error.message);
    for (const h of hits) console.log(`  ⊘ Hidden (excluded company): ${h.company} [${h.reason}]`);
    console.log(`✓ ${hits.length} job(s) from excluded companies hidden (saved as not interested).`);
  } catch (err: any) {
    console.warn(`[Company exclusion] Skipped: ${err?.message || err}`);
  }
}
