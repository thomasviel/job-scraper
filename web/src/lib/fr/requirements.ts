/**
 * Fork addition: diploma and experience the ad asks for, read from its text, shown as a label
 * ("Demande : Bac+2 · 1 an d'exp.") so the person sees at a glance whether the job is within reach
 * without opening it. Display only: nothing is hidden on these (ads often write "idéalement").
 */

export interface AdRequirements {
  /** Lowest level named: "Bac+2", "Bac+3"... or "Bac". */
  diploma: string | null;
  /** "1 an", "2 à 3 ans", "1re expérience", "débutant accepté". */
  experience: string | null;
  /** True when the ad softens the demand ("idéalement", "souhaité", "un plus"). */
  soft: boolean;
}

const DIPLOMA_LEVELS: [RegExp, number][] = [
  [/\bbac\s*\+\s*([2-8])\b/gi, -1], // level read from the match
  [/\b(?:BTS|DUT|BUT|DEUST)\b/g, 2], // capitals only: "but" is a common word
  [/\b(?:DCG|licence|bachelor)\b/gi, 3],
  [/\b(?:DSCG|DEC)\b/g, 5],
  // Not "Scrum Master", "Master Data".
  [/(?<!scrum\s)\b(?:master|MBA|dipl[oô]me d'ing[ée]nieur|[ée]cole d'ing[ée]nieurs?)\b(?!\s+data)/gi, 5],
];

function diplomaLevel(text: string): number | null {
  let min: number | null = null;
  for (const [re, level] of DIPLOMA_LEVELS) {
    for (const m of text.matchAll(re)) {
      const n = level === -1 ? Number(m[1]) : level;
      if (min === null || n < min) min = n;
    }
  }
  if (min !== null) return min;
  return /\b(?:niveau|dipl[oô]me|titulaire)\s+(?:d'un\s+)?bac\b/i.test(text) ? 0 : null;
}

const plural = (n: number) => (n > 1 ? "ans" : "an");

function experience(text: string): string | null {
  // "2 ans d'expérience", "3 à 5 ans d'expérience", "1 an minimum d'expérience"; "expérience
  // (significative) de 2 ans", "expérience ... (1 an minimum)". Company age ("fort de 30 ans
  // d'expérience", "depuis 20 ans") is left out: above 10 years, or after those words.
  const patterns = [
    /(\d{1,2})\s*(?:(?:à|-|ou)\s*(\d{1,2})\s*)?ans?\s+(?:minimum\s+|au moins\s+)?(?:d['’]\s*)?(?:une\s+)?exp[ée]rience/gi,
    /exp[ée]rience[^.\n]{0,60}?(?:d['’]au moins|minimum|de|\()\s*(\d{1,2})\s*(?:(?:à|-)\s*(\d{1,2})\s*)?ans?\b/gi,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const before = text.slice(Math.max(0, (m.index ?? 0) - 25), m.index ?? 0);
      if (/\b(?:fort|forte|forts|depuis|notre|nos|avec plus de)\s*(?:de\s*)?$/i.test(before)) continue;
      const a = Number(m[1]);
      const b = m[2] ? Number(m[2]) : null;
      if (!a || a > 10 || (b !== null && (b > 15 || b < a))) continue;
      return b ? `${a} à ${b} ans` : `${a} ${plural(a)}`;
    }
  }
  if (/d[ée]butant(?:\(?e\)?)?s?\s+(?:accept|bienvenu)/i.test(text)) return "débutant accepté";
  if (/premi[eè]re\s+exp[ée]rience/i.test(text)) return "1re expérience";
  return null;
}

/** Reads the requirements of an ad; null when it says nothing usable. */
export function adRequirements(description: string | null | undefined): AdRequirements | null {
  const text = (description || "").replace(/\\([-+()])/g, "$1"); // markdown escapes ("\- ", "\+")
  if (text.length < 200) return null;
  const level = diplomaLevel(text);
  const diploma = level === null ? null : level === 0 ? "Bac" : `Bac+${level}`;
  const exp = experience(text);
  if (!diploma && !exp) return null;
  const soft = /\bid[ée]alement\b|\bsouhait[ée]e?s?\b|\bserait un plus\b|\best un plus\b|\bappr[ée]ci[ée]e?\b/i.test(text);
  return { diploma, experience: exp, soft };
}

/** "Demande : Bac+2 · 1 an d'exp." */
export function requirementsLabel(r: AdRequirements): string {
  const parts = [r.diploma, r.experience ? (/\bans?$/.test(r.experience) ? `${r.experience} d'exp.` : r.experience) : null];
  return `Demande : ${parts.filter(Boolean).join(" · ")}`;
}

export const SOFT_REQUIREMENTS_TITLE =
  "Lu dans le texte de l'annonce. Elle écrit « idéalement », « souhaité » ou « un plus » : ce n'est peut-être pas obligatoire.";
export const REQUIREMENTS_TITLE = "Lu dans le texte de l'annonce : diplôme et expérience demandés.";
