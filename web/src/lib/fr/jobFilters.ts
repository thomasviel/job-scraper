/**
 * Fork addition: filters applied to the jobs of every source (LinkedIn, Adzuna, e-mail alerts...).
 *
 *  - Excluded title words (e.g. "stage", "alternance").
 *  - Distance: the job's town is located with the French government communes API
 *    (geo.api.gouv.fr, free, no key; only the town name is sent) and jobs farther than the radius
 *    from the chosen town are dropped. LinkedIn has no radius setting and widens a small town's
 *    search to the whole region; HelloWork, Ouest-France and France Travail alerts are by
 *    department or by a radius that does not match.
 *
 * Like the company exclusion (companyFilter.ts), matching jobs are saved as is_interested = false:
 * hidden, never scored, and not collected again. Setting: Settings > Search > French sources.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFrSourceSettings, type JobFilterSettings } from "./config";
import { isFullyRemote, remoteStatus } from "./remote";
import { hideWithReasons } from "./hiddenJobs";

export { isFullyRemote };

export interface FilterableJob {
  job_id: string | number;
  job_title?: string | null;
  location?: string | null;
  workplace_type?: string | null;
  description?: string | null;
  provider?: string | null;
}

interface Place {
  name: string;
  lat: number;
  lon: number;
  /** Set when the location was only a department ("Maine-et-Loire"): its code. */
  department?: string;
}

function normalize(value: string): string {
  return ` ${value
    // Fork: keep languages whose name is mostly symbols apart ("C#" is not "C", ".NET" is not "net").
    .replace(/c\s*#/gi, " csharp ")
    .replace(/f\s*#/gi, " fsharp ")
    .replace(/c\s*\+\+/gi, " cplusplus ")
    .replace(/\.net\b/gi, " dotnet ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** Regions and countries: a job located only this vaguely cannot be placed. */
const VAGUE_PLACES = new Set(
  [
    "France", "Auvergne-Rhône-Alpes", "Bourgogne-Franche-Comté", "Bretagne", "Brittany", "Centre-Val de Loire",
    "Corse", "Grand Est", "Hauts-de-France", "Île-de-France", "Ile-de-France", "Normandie", "Normandy",
    "Nouvelle-Aquitaine", "Occitanie", "Pays de la Loire", "Provence-Alpes-Côte d'Azur", "Europe", "EMEA",
  ].map((p) => normalize(p).trim())
);

/**
 * Town and department of a job location, as written by the sources:
 *   "Château-Gontier-sur-Mayenne, Pays de la Loire, France"  (LinkedIn)
 *   "Greater Nantes Metropolitan Area"                       (LinkedIn)
 *   "Greater Paris Metropolitan Region"                      (LinkedIn)
 *   "Laval (53), France"                                      (HelloWork)
 *   "Segré, Maine-et-Loire"                                   (Adzuna)
 *   "49 - Segré-en-Anjou Bleu"                                (France Travail)
 */
export function parseTown(location: string): { town: string; department: string | null } | null {
  let text = location.trim();
  if (!text) return null;
  const dept = text.match(/\((\d{2}|2[AB]|97\d)\)/i)?.[1] ?? text.match(/^(\d{2}|2[AB])\s*-\s*/i)?.[1] ?? null;
  // "Segré, Maine-et-Loire": the department written out, resolved later by locateTown.
  const departmentName = dept ? null : text.split(",").slice(1).map((p) => p.trim()).find((p) => p && !VAGUE_PLACES.has(normalize(p).trim())) ?? null;
  text = text.replace(/^(\d{2}|2[AB])\s*-\s*/i, "");
  let town = text.split(",")[0];
  town = town
    .replace(/\(.*?\)/g, " ")
    .replace(/^\s*(greater|région de|region de|agglomération de|secteur)\s+/i, "")
    .replace(/\s+(metropolitan (?:area|region)|area|et périphérie|et alentours)\s*$/i, "")
    .replace(/\b\d{5}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!town || VAGUE_PLACES.has(normalize(town).trim())) return null;
  if (/^(télétravail|teletravail|remote|à distance|full remote)$/i.test(town)) return null;
  return { town, department: dept ?? departmentName };
}

let departmentsPromise: Promise<Map<string, string>> | null = null;

/** Department code for a department name or code ("Maine-et-Loire" or "49" -> "49"), else null. */
async function departmentCode(value: string): Promise<string | null> {
  if (/^(\d{2}|2[AB]|97\d)$/i.test(value)) return value.toUpperCase();
  departmentsPromise ??= fetch("https://geo.api.gouv.fr/departements?fields=nom,code", { signal: AbortSignal.timeout(10000) })
    .then((res) => (res.ok ? res.json() : []))
    .then((list: Array<{ nom: string; code: string }>) => new Map(list.map((d) => [normalize(d.nom), d.code])))
    .catch(() => new Map<string, string>());
  return (await departmentsPromise).get(normalize(value)) ?? null;
}

const placeCache = new Map<string, Promise<Place | null>>();

/** Locates a French town (null when unknown or when the API cannot be reached). */
export function locateTown(town: string, department: string | null = null): Promise<Place | null> {
  const key = `${normalize(town)}|${department ?? ""}`;
  const cached = placeCache.get(key);
  if (cached) return cached;
  const promise = (async () => {
    const params = new URLSearchParams({
      nom: town,
      fields: "nom,centre,population",
      boost: "population",
      limit: "5",
    });
    const code = department ? await departmentCode(department) : null;
    if (code) params.set("codeDepartement", code);
    try {
      const res = await fetch(`https://geo.api.gouv.fr/communes?${params}`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = (await res.json()) as Array<{ nom: string; centre?: { coordinates?: [number, number] } }>;
      const withCentre = list.filter((c) => c.centre?.coordinates);
      // Exact name first, then a commune whose name starts with it ("Segré" -> "Segré-en-Anjou Bleu",
      // a merged commune), then the API's best match.
      const wanted = normalize(town);
      const lower = (v: string) => v.toLowerCase().replace(/[\s-]+/g, " ").trim();
      // Accents count first: "Bierné" (merged into Château-Gontier) is not "Bierne" (Nord).
      const best =
        withCentre.find((c) => lower(c.nom) === lower(town)) ??
        withCentre.find((c) => normalize(c.nom) === wanted) ??
        withCentre.find((c) => normalize(c.nom).startsWith(wanted)) ??
        withCentre[0];
      if (!best) return department ? null : await locateDepartment(town);
      const [lon, lat] = best.centre!.coordinates!;
      return { name: best.nom, lat, lon };
    } catch {
      // Network error or timeout: not cached, so a later call can try again.
      placeCache.delete(key);
      return null;
    }
  })();
  placeCache.set(key, promise);
  return promise;
}

/** A department written as the location ("Bouches-du-Rhône"): placed at its most populous town. */
async function locateDepartment(name: string): Promise<Place | null> {
  const code = await departmentCode(name);
  if (!code || /^\d{2}$|^2[AB]$|^97\d$/i.test(name.trim())) return null;
  try {
    const params = new URLSearchParams({ codeDepartement: code, fields: "nom,centre,population" });
    const res = await fetch(`https://geo.api.gouv.fr/communes?${params}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const list = (await res.json()) as Array<{ nom: string; population?: number; centre?: { coordinates?: [number, number] } }>;
    const first = list.filter((c) => c.centre?.coordinates).sort((a, b) => (b.population ?? 0) - (a.population ?? 0))[0];
    if (!first?.centre?.coordinates) return null;
    const [lon, lat] = first.centre.coordinates;
    return { name: `${first.nom} (${name})`, lat, lon, department: code };
  } catch {
    return null;
  }
}

const nearestCache = new Map<string, Promise<number | null>>();

/**
 * Distance from `center` to the closest town of a department: a job located only by its department
 * ("Maine-et-Loire") may be anywhere in it, so it is kept when part of the department is in range.
 */
let regionDepartmentsPromise: Promise<Map<string, string[]>> | null = null;

/** Department codes of a French region named alone ("Île-de-France, France"), else null. */
async function regionDepartments(location: string): Promise<{ name: string; codes: string[] } | null> {
  const name = location.split(",")[0].trim();
  if (!name || normalize(name).trim() === "france") return null;
  regionDepartmentsPromise ??= Promise.all([
    fetch("https://geo.api.gouv.fr/regions?fields=nom,code", { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : [])),
    fetch("https://geo.api.gouv.fr/departements?fields=code,codeRegion", { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : [])),
  ])
    .then(([regions, departments]: [Array<{ nom: string; code: string }>, Array<{ code: string; codeRegion: string }>]) => {
      const byRegion = new Map<string, string[]>();
      for (const r of regions) byRegion.set(normalize(r.nom), departments.filter((d) => d.codeRegion === r.code).map((d) => d.code));
      // English names LinkedIn sometimes uses.
      for (const [en, fr] of [["brittany", "bretagne"], ["normandy", "normandie"]]) {
        const codes = byRegion.get(normalize(fr));
        if (codes) byRegion.set(normalize(en), codes);
      }
      return byRegion;
    })
    .catch(() => new Map<string, string[]>());
  const codes = (await regionDepartmentsPromise).get(normalize(name));
  return codes && codes.length ? { name, codes } : null;
}

function nearestInDepartment(code: string, center: Place): Promise<number | null> {
  const key = `${code}|${center.lat},${center.lon}`;
  let promise = nearestCache.get(key);
  if (!promise) {
    promise = (async () => {
      try {
        const params = new URLSearchParams({ codeDepartement: code, fields: "centre" });
        const res = await fetch(`https://geo.api.gouv.fr/communes?${params}`, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) return null;
        const list = (await res.json()) as Array<{ centre?: { coordinates?: [number, number] } }>;
        let best: number | null = null;
        for (const c of list) {
          if (!c.centre?.coordinates) continue;
          const [lon, lat] = c.centre.coordinates;
          const km = distanceKm(center, { name: "", lat, lon });
          if (best === null || km < best) best = km;
        }
        return best;
      } catch {
        return null;
      }
    })();
    nearestCache.set(key, promise);
  }
  return promise;
}

export function distanceKm(a: Place, b: Place): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Builds the check for one settings document. It returns the reason a job is excluded
 * ("title: stage", "distance: Rennes, 87 km"), or null when the job is kept.
 */
export async function buildJobFilter(settings: JobFilterSettings) {
  // "Comptable sauf assistant comptable / secrétaire comptable": the word excludes a title unless
  // the title holds one of the exceptions ("Assistant(e) comptable" counts as "assistant comptable").
  const words = settings.excluded_title_words
    .map((w) => {
      const [word, except = ""] = w.split(/\s+sauf\s+/i);
      return { label: word.trim(), word: normalize(word), except: except.split("/").map(normalize).filter((e) => e.trim()) };
    })
    .filter((w) => w.word.trim());
  // Required words match the start of a word: " graphis" is in " stage graphiste ".
  const required = (settings.required_title_words ?? []).map((w) => normalize(w).trimEnd()).filter((w) => w.trim());
  const requiredText = (settings.required_text_words ?? []).map((w) => normalize(w).trimEnd()).filter((w) => w.trim());
  // Several zones: "Laval / Rennes" keeps a job within max_km of either town.
  const centers: Place[] = [];
  if (settings.distance_enabled && settings.center_town) {
    for (const town of settings.center_town.split(/\s*[\/;]\s*/).filter(Boolean)) {
      // geo.api.gouv.fr sometimes does not answer: without the centre the distance filter would be
      // skipped for the whole run, so it is asked again before giving up.
      let found = await locateTown(town);
      for (let attempt = 1; !found && attempt <= 3; attempt++) {
        await new Promise((r) => setTimeout(r, attempt * 5000));
        found = await locateTown(town);
      }
      if (found) centers.push(found);
      else console.warn(`[Filters] Town "${town}" not found: it is left out of the distance filter.`);
    }
  }

  return async (job: FilterableJob): Promise<string | null> => {
    const title = normalize(job.job_title || "");
    const plainTitle = title.replace(/ e(?= )/g, "");
    const byWord = words.find(
      // "Chargé(e) d'accueil" / "CHARGE-E D'ACCUEIL" match "Chargé d'accueil": the feminine "e" is ignored.
      (w) => (title.includes(w.word) || plainTitle.includes(w.word)) && !w.except.some((e) => title.includes(e) || plainTitle.includes(e))
    );
    if (byWord) return `title: ${byWord.label}`;
    if (required.length && !required.some((w) => title.includes(w))) return "title: none of the required words";
    if (requiredText.length) {
      const text = `${title} ${normalize((job.description || "").slice(0, 6000))} `;
      if (!requiredText.some((w) => text.includes(w))) return `ad: none of ${requiredText.map((w) => w.trim()).join(", ")}`;
    }

    if (settings.exclude_no_remote && remoteStatus(job) === "none") return "remote: the ad rules remote work out";

    if (!centers.length) return null;
    if (settings.keep_remote && isFullyRemote(job)) return null;
    const excludedDep = departmentOfLocation(job.location || "");
    if (excludedDep && (settings.excluded_departments ?? []).includes(excludedDep)) {
      return `distance: département ${excludedDep} exclu`;
    }
    // Kept when one zone keeps it; otherwise the reason given for the nearest zone.
    let reason: string | null = null;
    for (const center of centers) {
      const verdict = await byDistance(job, center);
      if (verdict === null) return null;
      if (reason === null || kmOf(verdict) < kmOf(reason)) reason = verdict;
    }
    return reason;
  };

  async function byDistance(job: FilterableJob, center: Place): Promise<string | null> {
    // A region ("Île-de-France, France", LinkedIn): kept when part of it is within range. Returns
    // undefined when the text is not a region.
    const byRegion = async (location: string): Promise<string | null | undefined> => {
      const region = await regionDepartments(location);
      if (!region) return undefined;
      const nearest = await Promise.all(region.codes.map((c) => nearestInDepartment(c, center)));
      const known = nearest.filter((n): n is number => n !== null);
      if (known.length === region.codes.length && Math.min(...known) > settings.max_km) {
        return `distance: ${region.name} (région), ${Math.round(Math.min(...known))} km`;
      }
      return null;
    };
    const parsed = parseTown(job.location || "");
    if (!parsed) {
      const verdict = await byRegion(job.location || "");
      if (verdict !== undefined) return verdict;
    }
    let place = parsed ? await locateTown(parsed.town, parsed.department) : null;
    // "Ille-et-Vilaine (35)" (Adzuna): only the department, not a town (the town search would return
    // a commune named after it, such as Châteauneuf-d'Ille-et-Vilaine). A real town of that name
    // ("Mayenne (53)") stays a town.
    if (parsed && (!place || normalize(place.name) !== normalize(parsed.town))) {
      const code = await departmentCode(parsed.town);
      if (code) {
        // The ad often names the town ("installée à Mûrs-Érigné", "situé à Angers"): use it.
        const inAd = await townFromDescription(job.description, code);
        if (inAd) {
          const km = distanceKm(center, inAd);
          return km > settings.max_km ? `distance: ${inAd.name} (d'après l'annonce), ${Math.round(km)} km` : null;
        }
        const nearest = await nearestInDepartment(code, center);
        if (nearest !== null) return nearest <= settings.max_km ? null : `distance: ${parsed.town} (département), ${Math.round(nearest)} km`;
      }
    }
    // "Bierné, Château-Gontier" (Adzuna): the second part is a nearby town, not a department. When the
    // first town is unknown or far from it (a homonym elsewhere in France), the second one is used.
    if (parsed?.department && !(await departmentCode(parsed.department))) {
      const area = await locateTown(parsed.department);
      if (area && (!place || distanceKm(place, area) > 40)) place = area;
    }
    if (!place) {
      // Town not found ("Montereau-faut-Yonne" for Montereau-Fault-Yonne): the region that follows it
      // ("…, Île-de-France, France") still tells whether the job can be within range.
      const rest = (job.location || "").split(",").slice(1).join(",").trim();
      const verdict = rest ? await byRegion(rest) : undefined;
      if (verdict !== undefined) return verdict;
      return settings.keep_unknown_location ? null : `distance: location "${job.location ?? ""}" unknown`;
    }
    if (place.department) {
      const inAd = await townFromDescription(job.description, place.department);
      if (inAd) {
        const km = distanceKm(center, inAd);
        return km > settings.max_km ? `distance: ${inAd.name} (d'après l'annonce), ${Math.round(km)} km` : null;
      }
      // Only the department is known: kept when part of it is within range.
      const nearest = await nearestInDepartment(place.department, center);
      if (nearest !== null && nearest <= settings.max_km) return null;
    }
    const km = distanceKm(center, place);
    return km > settings.max_km ? `distance: ${place.name}, ${Math.round(km)} km` : null;
  }
}

/** The department code a location names: "44 - Juigné-des-Moutiers", "Nantes (44)", "44000 Nantes". */
function departmentOfLocation(location: string): string | null {
  const m =
    location.match(/^\s*(\d{2}|2A|2B)\s*-/i) ??
    location.match(/\((\d{2}|2A|2B)\)/i) ??
    location.match(/\b(\d{2})\d{3}\b/);
  return m ? m[1].toUpperCase() : null;
}

const TOWN_IN_AD =
  /(?:situ[ée]e?s?|bas[ée]e?s?|install[ée]e?s?|implant[ée]e?s?|localis[ée]e?s?|poste|si[èe]ge|agence|usine|site)\s+(?:sur la commune de |dans la ville de |sur |en |au |à |a )([A-ZÉÈÂÎÔ][\p{L}'’]+(?:[ -](?:sur|sous|en|le|la|les|lès|de|du|des|d'|l'|[A-ZÉÈÂÎÔ][\p{L}'’]+)){0,4})/gu;
const TOWN_LINE = /(?:lieu(?: de travail)?|localisation|ville)\s*:\s*([A-ZÉÈÂÎÔ][\p{L}'’]+(?:[ -][\p{L}'’]+){0,4})/giu;
const TOWN_POSTCODE = /([A-ZÉÈÂÎÔ][\p{L}'’]+(?:[ -][\p{L}'’]+){0,3})\s*\((\d{5})\)|\b(\d{5})\s+([A-ZÉÈÂÎÔ][\p{L}'’]+(?:[ -][\p{L}'’]+){0,3})/gu;

/**
 * A town of the given department named in the ad text, or null. Used when the location is only a
 * department ("49 - Maine-et-Loire"): the first candidate that is a real town of that department wins.
 */
async function townFromDescription(description: string | null | undefined, department: string): Promise<Place | null> {
  const text = (description || "").slice(0, 3000);
  if (!text) return null;
  const candidates: string[] = [];
  for (const m of text.matchAll(TOWN_POSTCODE)) {
    const town = m[1] ?? m[4];
    const code = m[2] ?? m[3];
    if (town && code?.startsWith(department)) candidates.push(town);
  }
  for (const re of [TOWN_LINE, TOWN_IN_AD]) for (const m of text.matchAll(re)) candidates.push(m[1]);
  for (const raw of candidates.slice(0, 8)) {
    // "Angers et ses environs" -> try the full text, then shorter prefixes.
    const parts = raw.trim().replace(/[’]/g, "'").split(/\s+/);
    for (let n = parts.length; n >= 1; n--) {
      const name = parts.slice(0, n).join(" ").replace(/[-,.]+$/, "");
      if (name.length < 3 || /^(France|Maine|Loire|Pays|Anjou|CDI|CDD)$/i.test(name)) continue;
      const place = await locateTown(name, department);
      if (place && !place.department && normalize(place.name).startsWith(normalize(name).split(" ")[0])) return place;
    }
  }
  return null;
}

/** The distance in a reason ("distance: Rennes, 87 km"), for choosing the nearest zone; Infinity if none. */
function kmOf(reason: string): number {
  const m = reason.match(/(\d+) km\)?$/);
  return m ? Number(m[1]) : Infinity;
}

/** Marks the given jobs that fail the filters as not interested. Never throws. Returns how many. */
export async function hideFilteredJobs(
  supabase: SupabaseClient,
  jobs: FilterableJob[],
  options: { dryRun?: boolean } = {}
): Promise<number> {
  // Fork: companies to contact for a spontaneous application are chosen by hand, never filtered.
  jobs = jobs.filter((j) => j.provider !== "spontaneous");
  if (jobs.length === 0) return 0;
  try {
    const settings = (await loadFrSourceSettings(supabase)).filters;
    if (!settings.distance_enabled && !settings.exclude_no_remote && settings.excluded_title_words.length === 0 && !settings.required_title_words?.length && !settings.required_text_words?.length) return 0;
    const check = await buildJobFilter(settings);
    const hits: { id: string; label: string; reason: string; title: string | null }[] = [];
    for (const job of jobs) {
      const reason = await check(job);
      if (reason) hits.push({ id: String(job.job_id), label: `${job.job_title ?? "?"} — ${job.location ?? "?"}`, reason, title: job.job_title ?? null });
    }
    if (hits.length === 0) return 0;

    if (!options.dryRun) await hideWithReasons(supabase, hits);
    for (const h of hits) console.log(`  ⊘ ${options.dryRun ? "Would hide" : "Hidden"}: ${h.label} [${h.reason}]`);
    console.log(`✓ ${hits.length} job(s) ${options.dryRun ? "would be hidden" : "hidden"} by the filters (saved as not interested).`);
    return hits.length;
  } catch (err: any) {
    console.warn(`[Filters] Skipped: ${err?.message || err}`);
    return 0;
  }
}
