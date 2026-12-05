/**
 * Fork addition: how much remote work a job offers, read from its text.
 *
 * The workplace_type tag of the sources is not trusted on its own: LinkedIn and Ashby tag as
 * "onsite" many jobs whose text offers 2 or 3 remote days, and our LinkedIn "remote" search returns
 * hybrid or onsite jobs. Pure functions (no server code): used by the filters and by the job badges.
 */

export interface RemoteCheckableJob {
  job_title?: string | null;
  location?: string | null;
  workplace_type?: string | null;
  description?: string | null;
  provider?: string | null;
}

/** full: fully remote. partial: some remote days. none: the ad rules remote out. unknown: not said. */
export type RemoteStatus = "full" | "partial" | "none" | "unknown";

export function normalizeRemoteText(value: string): string {
  return ` ${value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** Words that, right before a phrase, turn it into its opposite ("pas de télétravail"). */
const NEGATION_BEFORE = / (pas de|pas en|pas du|pas|non|no|not|sans|aucun|aucune|0 jour de|0 jours de|zero) $/;
/** Words that, right after a phrase, turn it into its opposite ("télétravail : non"). */
const NEGATION_AFTER = /^ (non|impossible|non possible|pas possible|n est pas|exclu|not possible|not available|0|0 jours?|zero|aucun|aucune|none) /;

/** Occurrences of the phrase that are not negated. */
function affirmed(text: string, phrase: string): boolean {
  const p = ` ${phrase} `;
  for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + 1)) {
    const before = text.slice(Math.max(0, i - 25), i + 1);
    const after = text.slice(i + p.length - 1, i + p.length + 25);
    if (!NEGATION_BEFORE.test(before) && !NEGATION_AFTER.test(after)) return true;
  }
  return false;
}

function negated(text: string, phrase: string): boolean {
  const p = ` ${phrase} `;
  for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + 1)) {
    const before = text.slice(Math.max(0, i - 25), i + 1);
    const after = text.slice(i + p.length - 1, i + p.length + 25);
    if (NEGATION_BEFORE.test(before) || NEGATION_AFTER.test(after)) return true;
  }
  return false;
}

const FULL_REMOTE_PHRASES = [
  "full remote", "fully remote", "100 remote", "remote first", "remote only",
  "100 teletravail", "teletravail complet", "teletravail total", "teletravail integral",
  "teletravail a 100", "full teletravail", "totalement en teletravail", "entierement en teletravail",
  "entierement a distance", "100 a distance", "totalement a distance", "poste a distance", "remote from france", "remote in france",
];

const PARTIAL_REMOTE_PHRASES = [
  "teletravail", "tele travail", "teletravail partiel", "remote", "hybride", "hybrid", "home office",
  "travail a distance", "flex office", "remote work", "remote friendly", "remote possible", "jours de remote",
  "days remote", "days of remote", "work from home", "wfh",
];

/** The ad rules remote work out. */
const NO_REMOTE_PHRASES = [
  "100 presentiel", "100 en presentiel", "100 sur site", "presentiel uniquement", "uniquement en presentiel",
  "uniquement sur site", "poste en presentiel", "poste 100 presentiel", "full presentiel", "full on site",
  "fully on site", "100 on site", "on site only", "onsite only", "office based", "fully office based",
];

/**
 * True when the job is really fully remote.
 *  - The "remote" tag is trusted when the source sets it from the job's own data (company career
 *    sites, RemoteOK...), but not for LinkedIn: its Remote filter also returns on-site and hybrid
 *    jobs ("2 jours de télétravail par semaine"), and the main search tags jobs from keywords.
 *  - Otherwise the title or location must say remote / télétravail, or the description must say
 *    the job is fully remote.
 */
/** Sources whose "remote" tag does not mean fully remote (LinkedIn search filter, schema.org TELECOMMUTE...). */
const UNTRUSTED_REMOTE_TAG = new Set(["linkedin", "hellowork", "freework", "meteojob", "indeed", "adzuna"]);

export function isFullyRemote(job: RemoteCheckableJob): boolean {
  if (job.workplace_type === "remote" && job.provider && !UNTRUSTED_REMOTE_TAG.has(job.provider)) return true;
  const heading = normalizeRemoteText(`${job.job_title || ""} ${job.location || ""}`);
  if (/ (remote|teletravail|full remote) /.test(heading) && !/ (hybrid|hybride) /.test(heading)) return true;
  const text = normalizeRemoteText(`${job.job_title || ""} ${job.location || ""} ${job.description || ""}`);
  return FULL_REMOTE_PHRASES.some((p) => affirmed(text, p));
}

export function remoteStatus(job: RemoteCheckableJob): RemoteStatus {
  if (isFullyRemote(job)) return "full";
  const text = normalizeRemoteText(`${job.job_title || ""} ${job.location || ""} ${job.description || ""}`);
  if (PARTIAL_REMOTE_PHRASES.some((p) => affirmed(text, p))) return "partial";
  if (job.workplace_type === "hybrid") return "partial";
  if (
    NO_REMOTE_PHRASES.some((p) => text.includes(` ${p} `)) ||
    ["teletravail", "tele travail", "remote", "home office"].some((p) => negated(text, p))
  ) {
    return "none";
  }
  return "unknown";
}

const NUMBER_WORDS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, one: 1, two: 2, three: 3, four: 4 };

/** Remote days per week written in the ad ("2 jours de télétravail", "jusqu'à 3 jours"), else null. */
export function remoteDaysPerWeek(job: RemoteCheckableJob): number | null {
  const text = normalizeRemoteText(job.description || "");
  const n = "([1-4]|un|une|deux|trois|quatre|one|two|three|four)";
  const patterns = [
    new RegExp(` ${n} (?:a [1-4] )?jours? (?:de |en )?(?:teletravail|tele travail|remote)`),
    new RegExp(` (?:teletravail|remote) (?:jusqu a |de |a hauteur de |possible |partiel )*${n} (?:jours?|j) `),
    new RegExp(` ${n} (?:days?) (?:of )?(?:remote|from home|wfh)`),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return NUMBER_WORDS[m[1]] ?? Number(m[1]);
  }
  return null;
}

/** French badge for the job lists. */
export function remoteBadge(job: RemoteCheckableJob): { label: string; tone: "remote" | "hybrid" | "onsite" | "unknown" } {
  switch (remoteStatus(job)) {
    case "full":
      return { label: "100 % télétravail", tone: "remote" };
    case "partial": {
      const days = remoteDaysPerWeek(job);
      return { label: days ? `Télétravail ${days} j/sem.` : "Télétravail partiel", tone: "hybrid" };
    }
    case "none":
      return { label: "Sans télétravail", tone: "onsite" };
    default:
      return { label: "Télétravail ?", tone: "unknown" };
  }
}

export const REMOTE_BADGE_CLASSES: Record<"remote" | "hybrid" | "onsite" | "unknown", string> = {
  remote: "bg-purple-50 text-purple-700 border border-purple-200/70",
  hybrid: "bg-sky-50 text-sky-700 border border-sky-200/70",
  onsite: "bg-slate-100 text-slate-700",
  unknown: "bg-amber-50 text-amber-800 border border-amber-200/70",
};
