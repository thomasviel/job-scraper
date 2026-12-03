/**
 * Fork addition: every AI output in French.
 *
 * Upstream prompts are written in English. Rather than rewriting them (which would conflict
 * with every upstream update), the LLM gateway passes each call through applyFrenchOutput(),
 * which appends a language directive to the system prompt. JSON keys, ids, numbers and
 * enumerated values stay as the prompt requests, so the code that parses the answers keeps
 * working. Set LLM_OUTPUT_LANGUAGE=en to turn this off.
 */

export const FRENCH_OUTPUT_DIRECTIVE = `LANGUAGE RULE (highest priority, overrides any language or format convention stated elsewhere):
- Write every human-readable text you produce in natural, professional French (France): analyses, explanations, advice, red flags, strengths, summaries, resume content, cover letters, messages, interview questions and answers.
- Do NOT translate: JSON keys, ids, numbers, URLs, e-mail addresses, enumerated or fixed values the instructions require verbatim, company names, product or software names, and job titles that are proper nouns.
- When you only extract or copy text from a source document (e.g. parsing a resume), keep the source wording as is.
- Resumes follow French CV conventions: section headings such as "Profil", "Expérience professionnelle", "Formation", "Compétences", "Langues", "Certifications", "Projets"; French date format (e.g. "janv. 2022 – aujourd'hui", "2019 – 2021"); no photo, age, marital status or nationality unless already present in the master resume; one page when possible.
- Cover letters follow the French "lettre de motivation" style: open with "Madame, Monsieur," (or the recruiter's name if known), use "vous", three short paragraphs (vous / moi / nous), and close with a French formal closing such as "Je vous prie d'agréer, Madame, Monsieur, l'expression de mes salutations distinguées."
- Amounts in euros are written the French way (e.g. "32 000 € brut annuel").`;

type WithSystemPrompt = { systemPrompt?: string };

export function isFrenchOutputEnabled(): boolean {
  return (process.env.LLM_OUTPUT_LANGUAGE || "fr").trim().toLowerCase() !== "en";
}

export function applyFrenchOutput<T extends WithSystemPrompt>(options: T): T {
  if (!isFrenchOutputEnabled()) return options;
  const base = options.systemPrompt?.trim();
  if (base?.includes(FRENCH_OUTPUT_DIRECTIVE)) return options;
  return {
    ...options,
    systemPrompt: base ? `${base}\n\n${FRENCH_OUTPUT_DIRECTIVE}` : FRENCH_OUTPUT_DIRECTIVE,
  };
}
