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
  "groupe", "group", "the", "les", "le", "la", "l", "societe", "sas", "sa", "sarl", "cabinet", "agence", "mutuelle",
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

/* ------------------------------------------------------------------------------------------------
 * Same job posted by several temp agencies or sites under different names ("Assistant ADV" by Actual,
 * "ASSISTANT (F/H)" on France Travail): the employer names differ, so the checks above miss them.
 * Two visible jobs are treated as copies only on strong evidence, in the same town (both towns known):
 *   - they share a distinctive passage of the ad (8+ words in a row found in no other job of the
 *     last 60 days), and the employer names differ (one agency's boilerplate is not evidence);
 *   - or they have the same specific title (3+ words) and one of them has no employer name (France
 *     Travail partner copy);
 *   - or, same employer under another title, one ad is 90 %+ contained in the other (the start of an
 *     ad on France Travail, posted in full on Meteojob).
 * The more complete copy stays visible (full ad text first, then the oldest); the other is hidden
 * with "copy: <title> (<employer>)". A new copy of a job the person applied to is hidden with
 * "applied-copy: …". Weaker likenesses (same title by two agencies, no ad text) are not hidden: the
 * /verifier-pertinence skill lists them.
 * ---------------------------------------------------------------------------------------------- */

const SHINGLE = 6; // words per passage
const MIN_SHARED = 3; // 3 overlapping 6-word passages = 8 words in a row
const MAX_DF = 4; // a passage found in more jobs than this is boilerplate
const APPLIED = new Set(["applied", "interviewing", "offer", "rejected"]);

interface CopyRow {
  job_id: string;
  provider: string | null;
  company: string | null;
  job_title: string | null;
  location: string | null;
  description: string | null;
  status: string | null;
  application_date: string | null;
  is_interested: boolean | null;
  is_active: boolean | null;
  job_state: string | null;
  scraped_at: string | null;
}

function adShingles(description: string | null): Set<string> {
  const text = (description || "")
    .replace(/Offre reçue par une alerte e-mail[\s\S]*$/i, " ")
    // France Travail copies start with the contract and a heading the other sites don't have
    .replace(/^\s*\*\*[^*]{1,40}\*\*\s*/, " ")
    .replace(/^\s*(Descriptif|Description) du poste\s*:?\s*/i, " ")
    // a cut ad ends with a truncated word ("A...", "d'étude...")
    .replace(/\S*\.\.\.\s*$/, " ");
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE <= w.length; i++) out.add(w.slice(i, i + SHINGLE).join(" "));
  return out;
}

/** Same town, both towns known. */
function sameKnownPlace(a: string | null, b: string | null): boolean {
  const wa = placeWords(a);
  const wb = new Set(placeWords(b));
  return wa.length > 0 && wb.size > 0 && wa.some((w) => wb.has(w));
}

export class CopyFinder {
  private shingles = new Map<string, Set<string>>();
  private df = new Map<string, number>();

  constructor(rows: CopyRow[]) {
    for (const row of rows) {
      const s = adShingles(row.description);
      this.shingles.set(row.job_id, s);
      for (const sh of s) this.df.set(sh, (this.df.get(sh) || 0) + 1);
    }
  }

  /** Why `a` and `b` are the same job, or null. */
  evidence(a: CopyRow, b: CopyRow): string | null {
    if (a.job_id === b.job_id || !sameKnownPlace(a.location, b.location)) return null;
    const ta = normalizeJobTitle(a.job_title || "");
    const tb = normalizeJobTitle(b.job_title || "");
    // A generic title ("Assistant administratif") is not enough: at least 3 words.
    if (ta && ta === tb && ta.split(" ").length >= 3 && (isAnonymousCompany(a.company) || isAnonymousCompany(b.company)))
      return "same title, no employer";
    const ra = isAnonymousCompany(a.company) ? "" : companyRoot(a.company!);
    const rb = isAnonymousCompany(b.company) ? "" : companyRoot(b.company!);
    const sa = this.shingles.get(a.job_id);
    const sb = this.shingles.get(b.job_id);
    if (!sa || !sb) return null;
    if (ra && ra === rb) {
      // Same employer, other title: a copy only when one ad is (almost) entirely inside the other
      // (the France Travail start of an ad posted in full on Meteojob). Shared boilerplate is not enough.
      const [small, big] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
      if (ta === tb || small.size < 20) return null; // same title: handled by the checks above
      let inside = 0;
      for (const sh of small) if (big.has(sh)) inside++;
      return inside / small.size >= 0.9 ? "same ad text, same employer" : null;
    }
    let shared = 0;
    for (const sh of sa) if (sb.has(sh) && (this.df.get(sh) || 0) <= MAX_DF && ++shared >= MIN_SHARED) return "same ad text";
    return null;
  }
}

const COPY_COLUMNS =
  "job_id, provider, company, job_title, location, description, status, application_date, is_interested, is_active, job_state, scraped_at";

async function loadCopyCandidates(supabase: SupabaseClient): Promise<CopyRow[]> {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("jobs")
    .select(COPY_COLUMNS)
    .gte("scraped_at", since)
    .order("scraped_at", { ascending: true })
    .limit(4000);
  if (error) throw new Error(error.message);
  // Fork: companies to contact (spontaneous applications) are not job ads: never copies of each other.
  return (data || []).filter((r: any) => r.provider !== "spontaneous").map((r: any) => ({ ...r, job_id: String(r.job_id) }));
}

const isVisible = (r: CopyRow) =>
  r.is_interested !== false && r.is_active !== false && r.job_state === "new" && !r.application_date && !APPLIED.has(r.status || "");
const isApplied = (r: CopyRow) => Boolean(r.application_date) || APPLIED.has(r.status || "");
const label = (r: CopyRow) => `${(r.job_title || "?").replace(/\s*\(?[hf]\s*\/\s*[hf]\)?\s*/gi, " ").trim()} (${r.company || r.provider || "?"})`;

/**
 * After the filters, on newly saved jobs: hides the copies of a job already visible or applied to.
 * Never throws.
 */
export async function hideCrossAgencyCopies(supabase: SupabaseClient, newIds: string[]): Promise<number> {
  if (newIds.length === 0) return 0;
  try {
    const rows = await loadCopyCandidates(supabase);
    const finder = new CopyFinder(rows);
    const fresh = new Set(newIds);
    const hidden = new Set<string>();
    const hits: { id: string; reason: string; title: string | null }[] = [];
    const hide = (r: CopyRow, reason: string) => {
      hidden.add(r.job_id);
      hits.push({ id: r.job_id, reason, title: r.job_title });
    };
    // Existing jobs first, then the new ones: a new job is compared with everything before it.
    const ordered = [...rows.filter((r) => !fresh.has(r.job_id)), ...rows.filter((r) => fresh.has(r.job_id))];
    for (const job of ordered) {
      if (!fresh.has(job.job_id) || job.is_interested !== null || !isVisible(job)) continue;
      for (const other of ordered) {
        if (other.job_id === job.job_id) break; // only jobs before this one
        if (hidden.has(other.job_id) || !(isVisible(other) || isApplied(other))) continue;
        const why = finder.evidence(job, other);
        if (!why) continue;
        if (isApplied(other)) {
          hide(job, `applied-copy: ${label(other)}`);
        } else if (other.is_interested === null && hasFullText(job.description) && !hasFullText(other.description)) {
          hide(other, `copy: ${label(job)}`); // the new copy has the full ad: it is the one kept
        } else {
          hide(job, `copy: ${label(other)}`);
        }
        console.log(`[Doublons] ${why} : "${job.job_title}" (${job.job_id}) = "${other.job_title}" (${other.job_id}).`);
        break;
      }
    }
    if (hits.length === 0) return 0;
    await hideWithReasons(supabase, hits);
    console.log(`✓ ${hits.length} copie(s) d'une offre publiée par plusieurs agences ou sites masquée(s).`);
    return hits.length;
  } catch (err: any) {
    console.warn(`[Doublons] Copies entre agences non vérifiées : ${err?.message || err}`);
    return 0;
  }
}

/**
 * When the person marks a job as applied: hides the visible copies of that job, with
 * "applied-copy: <title> (<employer>)". Returns the hidden ids. Never throws.
 */
export async function hideCopiesOfAppliedJob(supabase: SupabaseClient, jobId: string): Promise<string[]> {
  try {
    const rows = await loadCopyCandidates(supabase);
    let applied = rows.find((r) => r.job_id === jobId);
    if (!applied) {
      const { data } = await supabase.from("jobs").select(COPY_COLUMNS).eq("job_id", jobId).maybeSingle();
      if (!data) return [];
      applied = { ...(data as any), job_id: String((data as any).job_id) } as CopyRow;
      rows.push(applied);
    }
    if (applied.provider === "spontaneous") return [];
    const finder = new CopyFinder(rows);
    const hits = rows
      .filter((r) => r.is_interested === null && isVisible(r) && finder.evidence(applied!, r))
      .map((r) => ({ id: r.job_id, reason: `applied-copy: ${label(applied!)}`, title: r.job_title }));
    if (hits.length > 0) await hideWithReasons(supabase, hits);
    return hits.map((h) => h.id);
  } catch (err: any) {
    console.warn(`[Doublons] Copies de l'offre ${jobId} non vérifiées : ${err?.message || err}`);
    return [];
  }
}
