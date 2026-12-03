import { FR_EXACT, FR_PATTERNS } from "./dictionary";

/** Whitespace-collapsed, trimmed form used as dictionary key. */
export function normalizeUiText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const exact = new Map<string, string>();
for (const [en, fr] of Object.entries(FR_EXACT)) exact.set(normalizeUiText(en), fr);
const knownFrench = new Set<string>(Array.from(exact.values()).map(normalizeUiText));

/**
 * Translates one UI string (a text node value or an attribute value).
 * - Returns the French text, keeping the original leading/trailing whitespace.
 * - Returns the input unchanged when there is nothing to translate (no letters, already French).
 * - Returns null when the string looks like English UI text missing from the dictionary.
 */
export function translateFr(value: string): string | null {
  const key = normalizeUiText(value);
  if (!key || !/[A-Za-z]/.test(key)) return value;
  if (knownFrench.has(key)) return value;

  let fr = exact.get(key);
  if (fr === undefined) {
    for (const [re, replace] of FR_PATTERNS) {
      const m = key.match(re);
      if (m) {
        fr = replace(m);
        knownFrench.add(normalizeUiText(fr));
        break;
      }
    }
  }
  if (fr === undefined) return null;

  const lead = value.match(/^\s*/)?.[0] ?? "";
  const trail = value.match(/\s*$/)?.[0] ?? "";
  return lead + fr + trail;
}
