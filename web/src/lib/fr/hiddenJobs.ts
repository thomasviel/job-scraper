/**
 * Fork addition: what the filters hid, and why (page /ecartees, open to everyone).
 *
 * Every job hidden by a filter keeps its reason (fr_hidden_reason). A hidden job is "suspect" when
 * it was hidden by a title word or by the remote rule while its title still contains one of the
 * person's own search words (Java, comptable...): those are re-read by the AI once
 * (scripts/review-hidden-jobs.ts) and flagged to the admin. Hiding for distance or for an excluded
 * company is a deliberate choice: never suspect.
 *
 * A job put back by the admin gets fr_hidden_reason = "restored": the filters never hide it again.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFrSourceSettings } from "./config";

export const RESTORED = "restored";

/** Generic words of job titles: too broad to say a hidden job was wanted. */
const GENERIC = new Set(
  "developpeur developpeuse developer ingenieur ingenieure engineer assistant assistante etudes etude developpement poste emploi offre senior junior confirme confirmee charge chargee".split(" ")
);

export function normalizeWords(value: string): string {
  return ` ${value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** Specific words of the person's searches (LinkedIn queries, Adzuna keywords). */
export async function profileKeywords(supabase: SupabaseClient): Promise<string[]> {
  const words = new Set<string>();
  const add = (text: unknown) => {
    if (typeof text !== "string") return;
    const n = normalizeWords(text).trim();
    for (const w of n.split(" ")) if (w.length >= 4 && !GENERIC.has(w)) words.add(w);
    const joined = n.replace(/ /g, "");
    if (n.includes(" ") && joined.length >= 6 && !GENERIC.has(joined)) words.add(joined); // "full stack" -> "fullstack"
  };
  try {
    const { data } = await supabase.from("app_settings").select("linkedin_search_queries").limit(1).maybeSingle();
    for (const q of (data?.linkedin_search_queries as string[] | null) || []) add(q);
    const fr = await loadFrSourceSettings(supabase);
    for (const k of fr.adzuna.keywords || []) add(k);
  } catch {
    /* no keyword: nothing is suspect */
  }
  return [...words];
}

/** Excluded words that always say what the person does not want (contract type, internship). */
const DELIBERATE = new Set(
  "stage stagiaire alternance alternant alternante apprenti apprentie apprentissage freelance interim cdd".split(" ")
);

/** True when a job hidden for `reason` still looks like what the person searches. */
export function isSuspect(title: string | null | undefined, reason: string, keywords: string[]): boolean {
  if (!/^(title|remote):/.test(reason)) return false;
  if (reason.startsWith("title:") && DELIBERATE.has(normalizeWords(reason.slice(6)).trim())) return false;
  const t = normalizeWords(title || "");
  const squeezed = t.replace(/ /g, "");
  return keywords.some((k) => t.includes(` ${k} `) || (k.length >= 6 && squeezed.includes(k)));
}

/**
 * Marks jobs as not interested with their reason. Jobs the admin restored, or the person already
 * reviewed, are left alone. Falls back to a plain update while the migration is not applied yet.
 */
export async function hideWithReasons(
  supabase: SupabaseClient,
  hits: { id: string; reason: string; title?: string | null }[]
): Promise<void> {
  if (hits.length === 0) return;
  const keywords = await profileKeywords(supabase);
  const now = new Date().toISOString();
  const groups = new Map<string, string[]>();
  for (const h of hits) {
    const key = `${h.reason}\u0000${isSuspect(h.title, h.reason, keywords)}`;
    groups.set(key, [...(groups.get(key) || []), h.id]);
  }
  for (const [key, ids] of groups) {
    const [reason, suspect] = key.split("\u0000");
    const { error } = await supabase
      .from("jobs")
      .update({ is_interested: false, fr_hidden_reason: reason, fr_hidden_at: now, fr_hidden_suspect: suspect === "true" })
      .in("job_id", ids)
      .is("is_interested", null)
      .or(`fr_hidden_reason.is.null,fr_hidden_reason.neq.${RESTORED}`);
    if (!error) continue;
    if (!/fr_hidden/.test(error.message)) throw new Error(error.message);
    // Columns missing (migration fr_20261206_01 not applied yet): hide without the reason.
    const plain = await supabase.from("jobs").update({ is_interested: false }).in("job_id", ids).is("is_interested", null);
    if (plain.error) throw new Error(plain.error.message);
  }
}

/** French label of a stored reason ("title: CAD" -> "Mot du titre : CAD"). */
export function reasonLabel(reason: string | null): string {
  if (!reason) return "Raison inconnue";
  const [kind, ...rest] = reason.split(":");
  const detail = rest.join(":").trim();
  switch (kind) {
    case "title":
      return `Mot du titre : ${detail}`;
    case "company":
      return `Entreprise exclue : ${detail}`;
    case "description":
      return `Entreprise exclue (annonce mentionnant « ${detail} »)`;
    case "distance":
      return `Trop loin : ${detail.replace(/^location "(.*)" unknown$/, "lieu « $1 » inconnu")}`;
    case "remote":
      return "Sans télétravail";
    case "adzuna":
      return `Titre hors des mots obligatoires Adzuna (${detail})`;
    case "duplicate":
      return `Même annonce, déjà affichée pour ${detail}`;
    case "copy":
      return `Doublon (même poste publié par une autre agence ou un autre site) : ${detail}`;
    case "applied-copy":
      return `Déjà postulé (même poste) : ${detail}`;
    default:
      return reason;
  }
}

/** Reason family, for the counters: "title: CAD" -> "title: CAD", "distance: Angers, 34 km" -> "distance". */
export function reasonFamily(reason: string | null): string {
  if (!reason) return "?";
  if (/^(title|company|description):/.test(reason)) return reason;
  return reason.split(":")[0];
}
