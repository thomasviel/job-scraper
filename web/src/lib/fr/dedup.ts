/**
 * Fork addition: catches duplicates that upstream's exact "company:::title" check misses, before
 * new jobs are saved (called from saveJobsToSupabase, so every source is covered):
 *   - the same job posted by two sources with slightly different titles
 *     ("Développeur Full Stack – Skywise F/H" / "Développeur Full Stack – Skywise (H/F)", "Labsoft" / "LabSoft");
 *   - the same job posted under two names of one company ("Cegedim Assurances" / "Cegedim").
 * Two jobs are duplicates when their titles are equal once gender markers, accents, punctuation and
 * case are ignored, their company names start with the same significant word, and they are in the
 * same town (or one has no town). Anonymous employers ("Recruteur anonyme") are never merged.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScrapedJob } from "@/lib/scraper/types";
import { hideWithReasons } from "./hiddenJobs";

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

/** A company name that says nothing about the employer: two such jobs are never merged. */
export function isAnonymousCompany(company: string | null | undefined): boolean {
  return !company || /anonyme|confidenti|non communiqu|non precise|non précisé|^n\/?c$/i.test(company.trim());
}

const GENERIC_PLACE_WORDS = new Set([
  "france", "pays", "loire", "brittany", "bretagne", "occitanie", "region", "area", "greater", "metropolitan",
  "remote", "teletravail", "europe", "sur", "les", "des", "aux", "saint", "sainte", "en", "le", "la",
  "haute", "garonne", "maine", "mayenne", "anjou", "ile",
]);

/** "Château-Gontier-sur-Mayenne (53), France" -> ["chateau", "gontier"] */
export function placeWords(location: string | null | undefined): string[] {
  return words(location || "").filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !GENERIC_PLACE_WORDS.has(w));
}

/** Same town, or one of the two has no town (remote, "France"): may be the same job. */
export function samePlace(a: string | null | undefined, b: string | null | undefined): boolean {
  const wa = placeWords(a);
  const wb = new Set(placeWords(b));
  if (wa.length === 0 || wb.size === 0) return true;
  return wa.some((w) => wb.has(w));
}

export interface AlsoOn {
  provider: string;
  url: string | null;
}

interface KnownJob {
  job_id: string;
  provider: string | null;
  location: string | null;
  thin: boolean | null;
  alsoOn: AlsoOn[];
  stored: boolean;
}

const MIN_FULL_AD = 400; // same threshold as the generated column jobs.fr_thin_ad

function hasFullText(description: string | null | undefined): boolean {
  return (
    (description || "").length >= MIN_FULL_AD &&
    !/Pas de texte d'annonce|sans texte dans l'e-mail/i.test(description || "")
  );
}

async function loadKnown(supabase: SupabaseClient): Promise<{ rows: any[]; extended: boolean }> {
  const rows: any[] = [];
  let extended = true;
  for (let offset = 0; ; offset += 1000) {
    const BASIC = "job_id, company, job_title, location, provider";
    let res: { data: any[] | null; error: { message: string } | null } = await supabase
      .from("jobs")
      .select(extended ? `${BASIC}, fr_thin_ad, fr_also_on` : BASIC)
      .range(offset, offset + 999);
    if (res.error && extended && offset === 0) {
      extended = false; // migration fr_20261206_02 not applied yet
      res = await supabase.from("jobs").select(BASIC).range(0, 999);
    }
    if (res.error) throw new Error(res.error.message);
    rows.push(...(res.data || []));
    if (!res.data || res.data.length < 1000) break;
  }
  return { rows, extended };
}

/**
 * Returns the jobs to save: drops a new job (unknown job_id) that is the same job as one already
 * stored under another id (or an earlier job of the batch): same company, same title once
 * normalized, same town (or no town on one side). Anonymous employers are never merged.
 * The stored job keeps a trace of the other site ("Aussi sur"), and takes the ad text of the
 * duplicate when it had none (it is then scored again on the full text).
 * Never throws: on a database error the batch is returned unchanged.
 */
export async function dropFuzzyDuplicates(supabase: SupabaseClient, jobs: ScrapedJob[]): Promise<ScrapedJob[]> {
  try {
    const { rows, extended } = await loadKnown(supabase);
    const known = new Map<string, KnownJob[]>(); // fuzzy key -> jobs with that key
    const knownIds = new Set<string>();
    const add = (key: string, job: KnownJob) => {
      const list = known.get(key);
      if (list) list.push(job);
      else known.set(key, [job]);
    };
    for (const row of rows) {
      knownIds.add(String(row.job_id));
      if (isAnonymousCompany(row.company)) continue;
      const key = fuzzyJobKey(row.company, row.job_title);
      if (!key) continue;
      add(key, {
        job_id: String(row.job_id),
        provider: row.provider ?? null,
        location: row.location ?? null,
        thin: typeof row.fr_thin_ad === "boolean" ? row.fr_thin_ad : null,
        alsoOn: Array.isArray(row.fr_also_on) ? row.fr_also_on : [],
        stored: true,
      });
    }

    const kept: ScrapedJob[] = [];
    for (const job of jobs) {
      const id = String(job.job_id);
      const key = isAnonymousCompany(job.company) ? null : fuzzyJobKey(job.company, job.job_title);
      const twin =
        key && !knownIds.has(id)
          ? (known.get(key) || []).find((k) => k.job_id !== id && samePlace(k.location, job.location))
          : undefined;
      if (twin) {
        console.log(`[Doublons] Ignoré : "${job.job_title}" (${job.company}, ${id}) = offre ${twin.job_id} déjà enregistrée.`);
        if (twin.stored && extended) await mergeIntoTwin(supabase, twin, job);
        continue;
      }
      if (key) add(key, { job_id: id, provider: job.provider ?? null, location: job.location ?? null, thin: null, alsoOn: [], stored: false });
      kept.push(job);
    }
    return kept;
  } catch (err: any) {
    console.warn(`[Doublons] Vérification impossible, offres enregistrées telles quelles : ${err?.message || err}`);
    return jobs;
  }
}

/** Records the duplicate's site on the stored job, and gives it the ad text it lacked. */
async function mergeIntoTwin(supabase: SupabaseClient, twin: KnownJob, dup: ScrapedJob): Promise<void> {
  try {
    const update: Record<string, unknown> = {};
    const provider = dup.provider || "";
    if (provider && provider !== twin.provider && !twin.alsoOn.some((a) => a.provider === provider)) {
      twin.alsoOn = [...twin.alsoOn, { provider, url: dup.application_url ?? null }];
      update.fr_also_on = twin.alsoOn;
    }
    if (twin.thin === true && hasFullText(dup.description)) {
      update.description = dup.description;
      update.resume_score = null; // scored again on the full text by the next scoring run
      twin.thin = false;
      console.log(`[Doublons] Offre ${twin.job_id} complétée avec le texte de l'annonce ${dup.job_id}.`);
    }
    if (Object.keys(update).length === 0) return;
    const { error } = await supabase.from("jobs").update(update).eq("job_id", twin.job_id);
    if (error) console.warn(`[Doublons] Mise à jour de ${twin.job_id} impossible : ${error.message}`);
  } catch (err: any) {
    console.warn(`[Doublons] Mise à jour de ${twin.job_id} impossible : ${err?.message || err}`);
  }
}

/** Temp agencies and recruitment firms: the same title in two towns is two different jobs. */
const AGENCY =
  /adecco|randstad|manpower|synergie|\bactual\b|adequat|proman|\bcrit\b|start people|samsic|partnaire|interim|intérim|supplay|temporis|expectra|hays|michael page|page personnel|winsearch|ambitio|tandem|work ?& ?you|skills|n[ée]odyme|fed (finance|business|human)|mateam|leader|gezim|appel m[ée]dical/i;

/**
 * Some employers post one ad in several towns (the same "Assistant comptable" in 7 nearby towns).
 * The save step keeps them all (a far copy may be hidden by the distance filter while a near one must
 * stay), so once the filters have run, only the oldest still visible copy stays visible: the newly
 * saved copies of a visible ad from the same employer are hidden. Agencies and anonymous employers are
 * left alone. Never throws.
 */
export async function hideMultiTownCopies(supabase: SupabaseClient, newIds: string[]): Promise<number> {
  if (newIds.length === 0) return 0;
  try {
    const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
    const { data, error } = await supabase
      .from("jobs")
      .select("job_id, company, job_title, location, scraped_at")
      .is("is_interested", null)
      .gte("scraped_at", since)
      .order("scraped_at", { ascending: true })
      .limit(5000);
    if (error) throw new Error(error.message);
    const fresh = new Set(newIds);
    // Oldest first: existing jobs, then the new ones in saving order (scraped_at decreases with the
    // batch order, so ties are broken by the batch position).
    const rows = (data || []).sort((a, b) => {
      const fa = fresh.has(String(a.job_id)) ? 1 : 0;
      const fb = fresh.has(String(b.job_id)) ? 1 : 0;
      if (fa !== fb) return fa - fb;
      return fa ? String(b.scraped_at).localeCompare(String(a.scraped_at)) : String(a.scraped_at).localeCompare(String(b.scraped_at));
    });
    const kept = new Map<string, { job_id: string; location: string | null }>();
    const hits: { id: string; reason: string; title: string | null }[] = [];
    for (const row of rows) {
      if (isAnonymousCompany(row.company) || AGENCY.test(row.company || "")) continue;
      const key = fuzzyJobKey(row.company, row.job_title);
      if (!key) continue;
      const first = kept.get(key);
      if (!first) {
        kept.set(key, { job_id: String(row.job_id), location: row.location ?? null });
        continue;
      }
      if (fresh.has(String(row.job_id))) {
        const town = (first.location || "").split(/[,(]/)[0].trim() || "?";
        hits.push({ id: String(row.job_id), reason: `duplicate: ${town}`, title: row.job_title ?? null });
      }
    }
    if (hits.length === 0) return 0;
    await hideWithReasons(supabase, hits);
    console.log(`✓ ${hits.length} copie(s) d'une même annonce publiée dans plusieurs villes masquée(s).`);
    return hits.length;
  } catch (err: any) {
    console.warn(`[Doublons] Annonces multi-villes non vérifiées : ${err?.message || err}`);
    return 0;
  }
}
