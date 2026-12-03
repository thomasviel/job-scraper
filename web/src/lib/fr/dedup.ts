/**
 * Fork addition: catches duplicates that upstream's exact "company:::title" check misses, before
 * new jobs are saved (called from saveJobsToSupabase, so every source is covered):
 *   - the same job posted by two sources with slightly different titles
 *     ("Développeur Full Stack – Skywise F/H" / "Développeur Full Stack – Skywise (H/F)", "Labsoft" / "LabSoft");
 *   - the same job posted under two names of one company ("Cegedim Assurances" / "Cegedim").
 * Two jobs are duplicates when their titles are equal once gender markers, accents, punctuation and
 * case are ignored, and their company names start with the same significant word.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScrapedJob } from "@/lib/scraper/types";

const GENERIC_COMPANY_WORDS = new Set([
  "groupe", "group", "the", "les", "le", "la", "l", "societe", "sas", "sa", "sarl", "cabinet", "agence",
]);

function words(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** "Développeur Python Confirmé H/F - Toulouse" -> "developpeur python confirme toulouse" */
export function normalizeJobTitle(title: string): string {
  const cleaned = title
    // gender / inclusive markers: H/F, (F/H), x/f/m, M/W/D, F-H
    .replace(/\(?\b[hfxmwd]\s*[/-]\s*[hfxmwd](\s*[/-]\s*[hfxmwd])?\b\)?/gi, " ")
    .replace(/\b(cdi|cdd)\b/gi, " ");
  return words(cleaned).join(" ");
}

/** "Cegedim Assurances" -> "cegedim", "Groupe ISAGRI" -> "isagri" */
export function companyRoot(company: string): string {
  return words(company).find((w) => !GENERIC_COMPANY_WORDS.has(w)) || "";
}

export function fuzzyJobKey(company: string | null | undefined, title: string | null | undefined): string | null {
  if (!company || !title) return null;
  const root = companyRoot(company);
  const t = normalizeJobTitle(title);
  return root && t ? `${root}:::${t}` : null;
}

/**
 * Returns the jobs to save: drops a new job (unknown job_id) whose fuzzy key matches a job already
 * stored under another id, or an earlier job of the same batch. Never throws: on a database error
 * the batch is returned unchanged.
 */
export async function dropFuzzyDuplicates(supabase: SupabaseClient, jobs: ScrapedJob[]): Promise<ScrapedJob[]> {
  try {
    const known = new Map<string, string>(); // fuzzy key -> job_id
    const knownIds = new Set<string>();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase
        .from("jobs")
        .select("job_id, company, job_title")
        .range(offset, offset + 999);
      if (error) throw new Error(error.message);
      for (const row of data || []) {
        knownIds.add(String(row.job_id));
        const key = fuzzyJobKey(row.company, row.job_title);
        if (key && !known.has(key)) known.set(key, String(row.job_id));
      }
      if (!data || data.length < 1000) break;
    }

    const kept: ScrapedJob[] = [];
    for (const job of jobs) {
      const id = String(job.job_id);
      const key = fuzzyJobKey(job.company, job.job_title);
      const twin = key ? known.get(key) : undefined;
      if (!knownIds.has(id) && twin && twin !== id) {
        console.log(`[Doublons] Ignoré : "${job.job_title}" (${job.company}, ${id}) = offre ${twin} déjà enregistrée.`);
        continue;
      }
      if (key && !known.has(key)) known.set(key, id);
      kept.push(job);
    }
    return kept;
  } catch (err: any) {
    console.warn(`[Doublons] Vérification impossible, offres enregistrées telles quelles : ${err?.message || err}`);
    return jobs;
  }
}
