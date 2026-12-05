/**
 * Fork addition: the "message du jour" of the home page (Settings > French sources > Message du jour).
 *
 * One message per day (Paris date), rotating between three kinds:
 *   - a joke from Blagues API (blagues-api.fr), "global" type only: no dark, borderline, "beauf"
 *     or blonde jokes. Needs BLAGUES_API_TOKEN (server env); fetched once per day (cached).
 *   - an encouragement from the list below (written for this app);
 *   - a progress note from the person's own data (applications this week, new jobs).
 * When a kind is unavailable (no token, API down, nothing to say), an encouragement is shown.
 */
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

export type DailyBoost =
  | { kind: "joke"; text: string; answer: string }
  | { kind: "encouragement"; text: string }
  | { kind: "progress"; text: string };

/** Kind, encouraging messages: no pressure, no jokes about unemployment, gender-neutral wording. */
export const ENCOURAGEMENTS: string[] = [
  "Chaque candidature envoyée est un ticket de plus dans la bonne loterie.",
  "Un « non » ne dit rien de ta valeur : il dit juste « pas ce poste-là ».",
  "Les bonnes nouvelles arrivent souvent sans prévenir. Garde ta boîte mail à l'œil.",
  "Tu n'as pas besoin de tout faire aujourd'hui. Une seule action, c'est déjà avancer.",
  "Ton expérience a de la valeur. Il suffit qu'un seul recruteur s'en rende compte.",
  "Prendre une pause, ça fait aussi partie de la recherche.",
  "La régularité bat la vitesse : un petit pas chaque jour, et le chemin se fait.",
  "Quelque part, une équipe cherche exactement quelqu'un comme toi.",
  "Relire une annonce, adapter une phrase, envoyer : tu sais faire, et tu le fais bien.",
  "Ce n'est pas une course : c'est le bon poste qui compte, pas le premier.",
  "Aujourd'hui, traite-toi avec la même bienveillance que tu aurais pour un proche qui cherche du travail.",
  "Les compétences que tu as gagnées ne disparaissent pas pendant la recherche.",
  "Un entretien raté, c'est un entraînement réussi pour le suivant.",
  "Tu as déjà surmonté des choses plus difficiles que cette recherche.",
  "Une candidature soignée vaut mieux que dix envoyées à la va-vite. Tu es sur la bonne voie.",
  "Le silence d'un recruteur n'est pas un jugement : c'est souvent juste une boîte mail débordée.",
  "Chaque offre lue t'apprend un peu plus ce que tu veux vraiment.",
  "Fais une chose qui te fait du bien aujourd'hui, en dehors de la recherche.",
  "Ton futur collègue ne le sait pas encore, mais il a de la chance.",
  "Les recherches d'emploi ont toutes une fin. La tienne aussi.",
  "Le chemin parcouru mérite d'être salué, même s'il n'est pas fini.",
  "Un café, une offre, une candidature. Et ensuite, une vraie pause.",
  "Ce qui compte, ce n'est pas le nombre de réponses, c'est la bonne réponse.",
  "Tu as le droit de trouver ça long. Et tu as le droit de continuer quand même.",
  "Ton sérieux et ta rigueur sont exactement ce que cherchent beaucoup d'employeurs.",
  "La prochaine annonce pourrait être la bonne. Il faut juste qu'elle croise ta route.",
  "Chaque jour où tu continues est un jour de gagné.",
  "Tu n'es pas en retard : tu es en chemin.",
  "Les petites victoires comptent : une réponse, un appel, un entretien. Note-les.",
  "Respire. Tu fais ce qu'il faut, et ça finira par payer.",
  "Pense à une réussite de ton parcours. Elle est toujours là, et elle parle pour toi.",
  "Un bon poste vaut la peine d'être attendu.",
  "Aujourd'hui, une seule mission : faire un pas, même petit.",
  "Ta candidature est peut-être en haut d'une pile en ce moment même.",
  "Le bon employeur appréciera exactement ce que tu as à offrir.",
  "Ce n'est pas la quantité d'offres qui compte, c'est de trouver celle qui te correspond.",
  "Tu mérites un travail où l'on te fait confiance. Il existe.",
  "Même les meilleurs ont essuyé des refus avant leur « oui ».",
  "Garde le cap : chaque effort d'aujourd'hui prépare ton premier jour de demain.",
  "N'oublie pas de célébrer les efforts, pas seulement les résultats.",
];

/** Days since 1970-01-01 in Europe/Paris, and the matching YYYY-MM-DD. */
export function parisDay(now = new Date()): { index: number; date: string } {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  return { index: Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000), date };
}

/** Spreads consecutive days over the list (stride coprime with its length). */
function pick<T>(list: T[], index: number): T {
  return list[(index * 7 + 3) % list.length];
}

interface BlagueApiJoke {
  joke?: string;
  answer?: string;
  type?: string;
}

/** One "global" joke per Paris day, cached for the day; null without token or on error. */
async function jokeOfTheDay(date: string): Promise<{ text: string; answer: string } | null> {
  const token = process.env.BLAGUES_API_TOKEN;
  if (!token) return null;
  const load = unstable_cache(
    async () => {
      const res = await fetch("https://www.blagues-api.fr/api/type/global/random", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Blagues API HTTP ${res.status}`);
      const data = (await res.json()) as BlagueApiJoke;
      if (data.type !== "global" || !data.joke || !data.answer) throw new Error("Blagues API: unexpected joke");
      return { text: data.joke.trim(), answer: data.answer.trim() };
    },
    ["fr-daily-joke", date],
    { revalidate: 86_400 }
  );
  try {
    return await load();
  } catch (err: any) {
    console.warn(`[DailyBoost] Blague indisponible : ${err?.message || err}`);
    return null;
  }
}

/** A progress note from the person's data, or null when there is nothing encouraging to say. */
async function progressNote(supabase: SupabaseClient): Promise<string | null> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const [applied, fresh] = await Promise.all([
    supabase.from("jobs").select("job_id", { count: "exact", head: true }).gte("application_date", weekAgo),
    supabase
      .from("jobs")
      .select("job_id", { count: "exact", head: true })
      .gte("scraped_at", dayAgo)
      .eq("is_active", true)
      .or("is_interested.is.null,is_interested.eq.true"),
  ]);
  const appliedCount = applied.count ?? 0;
  const freshCount = fresh.count ?? 0;
  if (appliedCount >= 2) return `${appliedCount} candidatures envoyées ces 7 derniers jours : bravo, c'est exactement comme ça qu'on avance !`;
  if (appliedCount === 1) return "Une candidature envoyée cette semaine : c'est un pas de plus, bravo !";
  if (freshCount >= 2) return `${freshCount} nouvelles offres sont arrivées depuis hier. Il y en a peut-être une pour toi.`;
  if (freshCount === 1) return "Une nouvelle offre est arrivée depuis hier : jette un œil, on ne sait jamais.";
  return null;
}

export async function getDailyBoost(supabase: SupabaseClient, now = new Date()): Promise<DailyBoost> {
  const { index, date } = parisDay(now);
  const encouragement: DailyBoost = { kind: "encouragement", text: pick(ENCOURAGEMENTS, index) };
  const kind = (["joke", "encouragement", "progress"] as const)[index % 3];

  if (kind === "joke") {
    const joke = await jokeOfTheDay(date);
    return joke ? { kind: "joke", ...joke } : encouragement;
  }
  if (kind === "progress") {
    const text = await progressNote(supabase).catch(() => null);
    return text ? { kind: "progress", text } : encouragement;
  }
  return encouragement;
}
