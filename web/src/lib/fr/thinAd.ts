/**
 * Fork addition: a job saved without its ad text (e-mail alerts of Adzuna, Indeed...): its score
 * only rests on the title. Same rule as the generated column jobs.fr_thin_ad.
 */
export function isThinAd(job: { description?: string | null; fr_thin_ad?: boolean | null }): boolean {
  if (typeof job.fr_thin_ad === "boolean") return job.fr_thin_ad;
  const d = job.description || "";
  return d.length < 400 || /Pas de texte d'annonce|sans texte dans l'e-mail/i.test(d);
}

export const THIN_AD_LABEL = "Note indicative · annonce non lue";
export const THIN_AD_TITLE = "L'annonce complète n'a pas pu être lue : la note ne repose que sur le titre.";
