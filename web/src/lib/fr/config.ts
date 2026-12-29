import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Settings for the French job sources added by this fork (Adzuna for now; email alerts and
 * France Travail later). Stored as one JSON document in the `fr_source_settings` table, kept
 * apart from upstream's `app_settings` so upstream updates do not conflict with it.
 */

export type AdzunaContractType = "permanent" | "contract" | "unknown";

export interface AdzunaSettings {
  enabled: boolean;
  /** Adzuna credentials. Empty -> ADZUNA_APP_ID / ADZUNA_APP_KEY env vars are used. */
  app_id: string;
  app_key: string;
  /** Words searched with OR (Adzuna `what_or`), e.g. ["secrétaire", "assistante"]. */
  keywords: string[];
  /** If set, a job is kept only if its title contains one of these (case/accent-insensitive).
   *  Adzuna matches keywords anywhere in the ad text, so this is what removes most noise. */
  required_title_words: string[];
  /** Jobs whose title contains one of these (case/accent-insensitive) are dropped. */
  exclude_title_words: string[];
  /** Town or area searched around (Adzuna `where`), e.g. "Segré". */
  where: string;
  distance_km: number;
  /** Contract types kept. "unknown" keeps offers whose contract type Adzuna does not report. */
  contract_types: AdzunaContractType[];
  /** Drop offers Adzuna marks as part time (offers with no information are kept). */
  full_time_only: boolean;
  max_days_old: number;
  /** Results requested per run (one API call; Adzuna allows up to 50). */
  max_results: number;
  /** Minimum hours between two API calls, to spare the Adzuna quota. */
  min_hours_between_runs: number;
  last_run_at?: string | null;
}

/** Location filter applied to remote job feeds (RemoteOK), which have no region filter of their own. */
export interface RemoteLocationSettings {
  /** false = keep remote jobs from every country. */
  filter_enabled: boolean;
  /** A job is kept when its location contains one of these (case/accent-insensitive). */
  allowed_locations: string[];
  /** Also keep jobs whose location says worldwide / anywhere / global. */
  keep_worldwide: boolean;
}

/** Jobs from these companies (e.g. ESN / IT consulting firms) are saved as "not interested". Applies to every source. */
export interface CompanyExclusionSettings {
  enabled: boolean;
  /** Matched against the company name, whole words, case/accent-insensitive. */
  excluded_companies: string[];
  /** Matched against the job description, whole words: catches firms missing from the list. */
  excluded_description_words: string[];
}

/** Where Direct ATS (company career sites) jobs must be located to be kept. */
export interface AtsLocationSettings {
  /** A job is kept when its location contains one of these (whole words). "France" = any French location. */
  allowed_places: string[];
  /** Also keep fully remote jobs open to France / Europe, wherever the company is. */
  keep_remote: boolean;
}

/** Second LinkedIn search: fully remote jobs anywhere in a wider area (the main search covers one city). */
export interface LinkedInRemoteSettings {
  enabled: boolean;
  /** LinkedIn location of the remote-only search, e.g. "France". */
  location: string;
}

/** Filters applied to the jobs of every source (src/lib/fr/jobFilters.ts). */
export interface JobFilterSettings {
  /** Jobs whose title contains one of these (whole words, case/accent-insensitive) are hidden. */
  excluded_title_words: string[];
  /**
   * Fork: when not empty, a job is hidden unless its title holds one of these. Each entry matches the
   * start of a word ("graphis" matches "graphiste", "graphisme"), case/accent-insensitive.
   */
  required_title_words: string[];
  /** One of these words must be in the title or the ad text ("stage" for an internship search). */
  required_text_words?: string[];
  /** Hide jobs farther than max_km from center_town. */
  distance_enabled: boolean;
  /** French town the distance is measured from, e.g. "Segré-en-Anjou Bleu". */
  center_town: string;
  max_km: number;
  /** Fully remote jobs are kept wherever the company is. */
  keep_remote: boolean;
  /** Jobs whose location cannot be placed (region only, "France"...) are kept. */
  keep_unknown_location: boolean;
  /** Hide jobs whose ad rules remote work out ("100 % présentiel", "pas de télétravail"). Jobs that do not say are kept. */
  exclude_no_remote: boolean;
  /** Department codes always hidden, whatever the distance ("44"). */
  excluded_departments?: string[];
}

/** Suggested title words for someone looking for a job, not a training contract. */
export const SUGGESTED_EXCLUDED_TITLE_WORDS: string[] = ["stage", "stagiaire", "alternance", "alternant", "alternante", "apprenti", "apprentie", "apprentissage"];

/** Fork: a daily message on the home page (joke, encouragement or progress), to keep spirits up. */
export interface DailyBoostSettings {
  enabled: boolean;
}

export interface AdeccoSettings {
  /** RSS feed URLs of Adecco searches (the "RSS" button of an adecco.com search). */
  feeds: string[];
}

export interface FrSourceSettings {
  daily_boost: DailyBoostSettings;
  adecco: AdeccoSettings;
  adzuna: AdzunaSettings;
  filters: JobFilterSettings;
  remote: RemoteLocationSettings;
  companies: CompanyExclusionSettings;
  ats: AtsLocationSettings;
  linkedin_remote: LinkedInRemoteSettings;
}

/** Main ESN / IT and engineering consulting firms in France (editable in the settings). */
export const DEFAULT_EXCLUDED_COMPANIES: string[] = [
  "Accenture", "Akkodis", "Akka", "Alten", "Altran", "Amaris", "Apside", "Astek", "Atos", "Aubay",
  "Ausy", "Avanade", "Capgemini", "Cat-Amania", "CGI", "CS Group", "Davidson", "Devoteam", "Eviden",
  "Expleo", "Extia", "Infotel", "Inetum", "Ippon", "Klee", "Magellan Partners", "Modis", "Neosoft",
  "Octo Technology", "Onepoint", "Randstad Digital", "Scalian", "Segula", "SII", "Smile",
  "Sogeti", "Sopra Steria", "Sully Group", "Sword", "Talan", "Viveris", "Wavestone", "Zenika",
];

export const DEFAULT_EXCLUDED_DESCRIPTION_WORDS: string[] = [
  "ESN", "SSII", "entreprise de services du numérique", "entreprise de services numériques",
  "société de services du numérique", "société de services numériques",
];

/** Default allowed locations for remote jobs: Europe (regions, countries, major cities). */
export const DEFAULT_REMOTE_ALLOWED_LOCATIONS: string[] = [
  "Europe", "EU", "EEA", "EMEA", "CET", "CEST",
  "France", "Germany", "Deutschland", "Spain", "España", "Portugal", "Italy", "Belgium",
  "Netherlands", "Luxembourg", "Switzerland", "Suisse", "Austria", "Ireland", "United Kingdom",
  "UK", "England", "Scotland", "Wales", "Denmark", "Sweden", "Sverige", "Norway", "Finland",
  "Iceland", "Poland", "Czech", "Czechia", "Slovakia", "Hungary", "Romania", "Bulgaria",
  "Greece", "Croatia", "Slovenia", "Serbia", "Estonia", "Latvia", "Lithuania", "Ukraine",
  "Malta", "Cyprus", "Monaco", "Andorra",
  "Paris", "Toulouse", "Lyon", "Marseille", "Bordeaux", "Nantes", "Lille", "Montpellier",
  "Nice", "Rennes", "Strasbourg", "Grenoble", "London", "Manchester", "Edinburgh", "Dublin",
  "Berlin", "Munich", "München", "Hamburg", "Frankfurt", "Cologne", "Amsterdam", "Rotterdam",
  "Brussels", "Bruxelles", "Madrid", "Barcelona", "Valencia", "Lisbon", "Lisboa", "Porto",
  "Milan", "Milano", "Rome", "Roma", "Zurich", "Geneva", "Genève", "Lausanne", "Basel",
  "Vienna", "Wien", "Prague", "Warsaw", "Krakow", "Wroclaw", "Budapest", "Bucharest", "Sofia",
  "Athens", "Copenhagen", "Stockholm", "Oslo", "Helsinki", "Tallinn", "Riga", "Vilnius",
];

export const DEFAULT_FR_SOURCE_SETTINGS: FrSourceSettings = {
  adecco: { feeds: [] },
  daily_boost: { enabled: false },
  adzuna: {
    enabled: false,
    app_id: "",
    app_key: "",
    keywords: [],
    required_title_words: [],
    exclude_title_words: [],
    where: "",
    distance_km: 25,
    contract_types: ["permanent", "contract", "unknown"],
    full_time_only: false,
    max_days_old: 14,
    max_results: 50,
    min_hours_between_runs: 20,
    last_run_at: null,
  },
  remote: {
    filter_enabled: true,
    allowed_locations: DEFAULT_REMOTE_ALLOWED_LOCATIONS,
    keep_worldwide: true,
  },
  companies: {
    enabled: false,
    excluded_companies: DEFAULT_EXCLUDED_COMPANIES,
    excluded_description_words: DEFAULT_EXCLUDED_DESCRIPTION_WORDS,
  },
  ats: {
    allowed_places: ["France"],
    keep_remote: true,
  },
  linkedin_remote: {
    enabled: true,
    location: "France",
  },
  filters: {
    excluded_title_words: [],
    required_title_words: [],
    distance_enabled: false,
    center_town: "",
    max_km: 25,
    keep_remote: true,
    keep_unknown_location: true,
    exclude_no_remote: false,
  },
};

const SETTINGS_ROW_ID = 1;

function cleanList(value: unknown, max = 50): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(value.map((v) => String(v ?? "").trim()).filter((v) => v.length > 0))
  ).slice(0, max);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Fills defaults and clamps values so a partial or hand-edited document is always usable. */
export function normalizeFrSourceSettings(raw: unknown): FrSourceSettings {
  const d = DEFAULT_FR_SOURCE_SETTINGS.adzuna;
  const a = ((raw as any)?.adzuna ?? {}) as Partial<AdzunaSettings>;
  const contractTypes = cleanList(a.contract_types).filter((c): c is AdzunaContractType =>
    ["permanent", "contract", "unknown"].includes(c)
  );
  return {
    adzuna: {
      enabled: Boolean(a.enabled),
      app_id: typeof a.app_id === "string" ? a.app_id.trim() : "",
      app_key: typeof a.app_key === "string" ? a.app_key.trim() : "",
      keywords: cleanList(a.keywords),
      required_title_words: cleanList(a.required_title_words),
      exclude_title_words: cleanList(a.exclude_title_words),
      where: typeof a.where === "string" ? a.where.trim() : "",
      distance_km: clampNumber(a.distance_km, 0, 200, d.distance_km),
      contract_types: a.contract_types === undefined ? d.contract_types : contractTypes,
      full_time_only: Boolean(a.full_time_only),
      max_days_old: clampNumber(a.max_days_old, 1, 90, d.max_days_old),
      max_results: clampNumber(a.max_results, 1, 50, d.max_results),
      min_hours_between_runs: clampNumber(a.min_hours_between_runs, 0, 168, d.min_hours_between_runs),
      last_run_at: typeof a.last_run_at === "string" ? a.last_run_at : null,
    },
    remote: normalizeRemoteSettings((raw as any)?.remote),
    companies: normalizeCompanySettings((raw as any)?.companies),
    ats: normalizeAtsSettings((raw as any)?.ats),
    linkedin_remote: normalizeLinkedInRemoteSettings((raw as any)?.linkedin_remote),
    filters: normalizeFilterSettings((raw as any)?.filters),
    daily_boost: { enabled: Boolean((raw as any)?.daily_boost?.enabled) },
    adecco: {
      feeds: cleanList((raw as any)?.adecco?.feeds, 20).filter((u) =>
        /^https:\/\/feeds\.adecco\.com\/api\/v1\/filterjobfeed\?/.test(u)
      ),
    },
  };
}

function normalizeFilterSettings(raw: unknown): JobFilterSettings {
  const d = DEFAULT_FR_SOURCE_SETTINGS.filters;
  const f = (raw ?? {}) as Partial<JobFilterSettings>;
  return {
    excluded_title_words: cleanList(f.excluded_title_words, 100),
    required_title_words: cleanList(f.required_title_words, 100),
    required_text_words: cleanList(f.required_text_words, 50),
    distance_enabled: Boolean(f.distance_enabled),
    center_town: typeof f.center_town === "string" ? f.center_town.trim() : "",
    max_km: clampNumber(f.max_km, 1, 500, d.max_km),
    keep_remote: f.keep_remote === undefined ? d.keep_remote : Boolean(f.keep_remote),
    keep_unknown_location: f.keep_unknown_location === undefined ? d.keep_unknown_location : Boolean(f.keep_unknown_location),
    exclude_no_remote: Boolean(f.exclude_no_remote),
    excluded_departments: cleanList(f.excluded_departments, 20)
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^(\d{2,3}|2A|2B)$/.test(c)),
  };
}

function normalizeLinkedInRemoteSettings(raw: unknown): LinkedInRemoteSettings {
  const d = DEFAULT_FR_SOURCE_SETTINGS.linkedin_remote;
  const l = (raw ?? {}) as Partial<LinkedInRemoteSettings>;
  const location = typeof l.location === "string" ? l.location.trim() : "";
  return {
    enabled: l.enabled === undefined ? d.enabled : Boolean(l.enabled),
    location: location || d.location,
  };
}

function normalizeAtsSettings(raw: unknown): AtsLocationSettings {
  const d = DEFAULT_FR_SOURCE_SETTINGS.ats;
  const a = (raw ?? {}) as Partial<AtsLocationSettings>;
  return {
    allowed_places: a.allowed_places === undefined ? d.allowed_places : cleanList(a.allowed_places, 100),
    keep_remote: a.keep_remote === undefined ? d.keep_remote : Boolean(a.keep_remote),
  };
}

function normalizeCompanySettings(raw: unknown): CompanyExclusionSettings {
  const d = DEFAULT_FR_SOURCE_SETTINGS.companies;
  const c = (raw ?? {}) as Partial<CompanyExclusionSettings>;
  return {
    enabled: Boolean(c.enabled),
    excluded_companies:
      c.excluded_companies === undefined ? d.excluded_companies : cleanList(c.excluded_companies, 300),
    excluded_description_words:
      c.excluded_description_words === undefined
        ? d.excluded_description_words
        : cleanList(c.excluded_description_words, 100),
  };
}

function normalizeRemoteSettings(raw: unknown): RemoteLocationSettings {
  const d = DEFAULT_FR_SOURCE_SETTINGS.remote;
  const r = (raw ?? {}) as Partial<RemoteLocationSettings>;
  return {
    filter_enabled: r.filter_enabled === undefined ? d.filter_enabled : Boolean(r.filter_enabled),
    allowed_locations:
      r.allowed_locations === undefined ? d.allowed_locations : cleanList(r.allowed_locations, 300),
    keep_worldwide: r.keep_worldwide === undefined ? d.keep_worldwide : Boolean(r.keep_worldwide),
  };
}

export async function loadFrSourceSettings(supabase: SupabaseClient): Promise<FrSourceSettings> {
  const { data, error } = await supabase
    .from("fr_source_settings")
    .select("config")
    .eq("id", SETTINGS_ROW_ID)
    .maybeSingle();
  if (error) {
    throw new Error(
      `Could not read fr_source_settings (${error.message}). Has the "French sources" migration been applied?`
    );
  }
  return normalizeFrSourceSettings(data?.config);
}

export async function saveFrSourceSettings(
  supabase: SupabaseClient,
  settings: FrSourceSettings
): Promise<FrSourceSettings> {
  const normalized = normalizeFrSourceSettings(settings);
  const { error } = await supabase
    .from("fr_source_settings")
    .upsert({ id: SETTINGS_ROW_ID, config: normalized, updated_at: new Date().toISOString() });
  if (error) throw new Error(`Could not save fr_source_settings: ${error.message}`);
  return normalized;
}
