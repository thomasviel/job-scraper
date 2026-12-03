/**
 * Fork addition: more company career-site providers for the "Direct ATS" source
 * (upstream handles Greenhouse, Lever and Ashby): SmartRecruiters, Recruitee, Workable and
 * Teamtailor (public RSS feed). All four expose public job lists without a key.
 *
 * Company entries in Settings > Search > Direct ATS:
 *   - "mycompany"                  tried on every provider (upstream ones first)
 *   - "workable:mycompany", "recruitee:mycompany", "teamtailor:mycompany", "smartrecruiters:MyCompany1"
 *                                  one provider only
 *
 * Only jobs located in France, or remote from a European country, are kept: these boards
 * often list a company's jobs worldwide. The allowed places are then narrowed by
 * buildAtsLocationFilter (setting, applied to every Direct ATS provider).
 */
import type { ScrapedJob } from "@/lib/scraper/types";
import { convertHtmlToMarkdown } from "@/lib/scraper/html-to-markdown";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { DEFAULT_FR_SOURCE_SETTINGS, loadFrSourceSettings, type AtsLocationSettings } from "@/lib/fr/config";

const UA = "JobTrack/2.0 (Open Source Job Discovery Engine)";
const TIMEOUT_MS = 20000;

export const EXTRA_ATS_PROVIDERS = ["smartrecruiters", "recruitee", "workable", "teamtailor"] as const;
type ExtraProvider = (typeof EXTRA_ATS_PROVIDERS)[number];

const EUROPE_COUNTRY_CODES = new Set([
  "fr", "be", "lu", "ch", "de", "at", "nl", "es", "pt", "it", "ie", "gb", "uk", "dk", "se", "no", "fi",
  "is", "pl", "cz", "sk", "hu", "ro", "bg", "gr", "hr", "si", "ee", "lv", "lt", "mt", "cy", "mc", "ad",
]);

// ---------------------------------------------------------------- Title matching (FR + EN)

function normalize(value: string): string {
  return ` ${value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\bfull[\s-]?stack\b/g, "fullstack")
    .replace(/\bback[\s-]?end\b/g, "backend")
    .replace(/\bfront[\s-]?end\b/g, "frontend")
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim()} `;
}

/** Role words: a query made only of these matches any developer/engineer title. */
const ROLE_WORDS = new Set([
  "developpeur", "developpeuse", "developer", "dev", "engineer", "ingenieur", "ingenieure",
  "software", "logiciel", "programmeur", "programmer", "h", "f", "et", "de", "du", "des", "en",
  "and", "the", "of", "senior", "junior", "confirme", "confirmee", "lead",
]);
const ROLE_TITLE = /\b(developpeu\w*|developer|dev|engineer|ingenieur\w*|programm\w*|software)\b/;
const NOT_DEV_TITLE = /\b(sales|business developer|business development|commercial|account)\b/;

/**
 * True when the title fits one of the search queries, whatever their language: every
 * non-role word of a query must appear in the title ("Développeur Java" -> "java"), and the
 * title must be a developer/engineer role.
 */
export function titleMatchesQueries(title: string, queries: string[]): boolean {
  const t = normalize(title);
  if (!ROLE_TITLE.test(t) || NOT_DEV_TITLE.test(t)) return false;
  if (queries.length === 0) return true;
  return queries.some((q) => {
    const domain = normalize(q).trim().split(" ").filter((w) => w && !ROLE_WORDS.has(w));
    return domain.every((w) => t.includes(` ${w} `));
  });
}

/**
 * Adds an English form of French queries ("Développeur Java" -> "java developer") so that
 * upstream's English-only matcher also accepts English job titles.
 */
export function withEnglishQueryVariants(queries: string[]): string[] {
  const out = new Set(queries);
  for (const q of queries) {
    const n = normalize(q).trim();
    const words = n.split(" ").filter((w) => w && !ROLE_WORDS.has(w));
    if (words.length === n.split(" ").length) continue; // no French role word to translate
    out.add(words.length ? `${words.join(" ")} developer` : "developer");
  }
  return Array.from(out);
}

// ---------------------------------------------------------------- Location

const FRENCH_PLACES = [
  "france", "paris", "ile de france", "toulouse", "blagnac", "labege", "colomiers", "lyon", "marseille",
  "aix en provence", "bordeaux", "nantes", "lille", "montpellier", "nice", "sophia antipolis", "rennes",
  "strasbourg", "grenoble", "rouen", "tours", "angers", "dijon", "clermont ferrand", "brest", "caen",
  "metz", "nancy", "orleans", "reims", "le mans", "limoges", "pau", "biarritz", "annecy",
];
const REMOTE_WORDS = ["remote", "teletravail", "full remote", "anywhere", "worldwide"];
const EUROPE_WORDS = ["europe", "emea", "eu", "cet", "france"];

const LOOKALIKE = / (tx|texas|ontario|kentucky|usa|united states) /;

function isFrenchText(loc: string): boolean {
  return loc.includes(" france ") || FRENCH_PLACES.some((p) => loc.includes(` ${p} `));
}

function isRemoteEuropeText(text: string): boolean {
  return REMOTE_WORDS.some((w) => text.includes(` ${w} `)) && EUROPE_WORDS.some((w) => text.includes(` ${w} `));
}

/**
 * Location rule for Direct ATS jobs, from Settings > Sources françaises > Sites carrière:
 * a job is kept when its location contains an allowed place ("France" = anywhere in France),
 * or, if keep_remote, when it is fully remote and open to France / Europe ("Remote - EMEA",
 * "Anywhere in France", or a title like "Backend Engineer (Paris or Remote France)").
 */
export function buildAtsLocationFilter(settings: AtsLocationSettings) {
  const places = settings.allowed_places.map((p) => normalize(p).trim()).filter(Boolean);
  return (job: Pick<ScrapedJob, "location" | "provider" | "workplace_type" | "job_title">): boolean => {
    const loc = normalize(job.location || "");
    if (LOOKALIKE.test(loc)) return false;
    const extra = (EXTRA_ATS_PROVIDERS as readonly string[]).includes(String(job.provider));
    const remote = extra
      ? job.workplace_type === "remote" // country already checked (France / Europe)
      : isRemoteEuropeText(loc) || isRemoteEuropeText(normalize(job.job_title || ""));
    if (settings.keep_remote && remote) return true;
    if (!loc.trim()) return false;
    if (places.length === 0) return isFrenchText(loc);
    return places.some((p) => (p === "france" ? isFrenchText(loc) : loc.includes(` ${p} `)));
  };
}

export async function loadAtsLocationFilter() {
  let settings = DEFAULT_FR_SOURCE_SETTINGS.ats;
  try {
    settings = (await loadFrSourceSettings(createSupabaseStaticClient())).ats;
  } catch (err: any) {
    console.warn(`[Direct ATS] Location settings unavailable, keeping jobs in France: ${err?.message || err}`);
  }
  console.log(
    `[Direct ATS] Allowed places: ${settings.allowed_places.join(", ") || "France"}${settings.keep_remote ? " + full remote (France/Europe)" : ""}.`
  );
  return buildAtsLocationFilter(settings);
}

// ---------------------------------------------------------------- Providers

interface Candidate {
  id: string;
  title: string;
  company: string;
  city?: string | null;
  countryCode?: string | null;
  remote?: boolean;
  url: string;
  postedAt?: string | null;
  html?: string | null;
  employment?: string | null;
}

async function getJson(url: string, init?: RequestInit): Promise<any | null> {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, Accept: "application/json", ...(init?.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) console.warn(`[Direct ATS] Rate limited (HTTP 429) on ${new URL(url).host}: try again later.`);
  if (!res.ok) return null;
  return res.json();
}

async function listWorkable(slug: string): Promise<Candidate[] | null> {
  const data = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}?details=true`);
  if (!data || !Array.isArray(data.jobs)) return null;
  return data.jobs.map((j: any) => {
    const loc = Array.isArray(j.locations) && j.locations[0] ? j.locations[0] : {};
    return {
      id: String(j.shortcode),
      title: String(j.title || ""),
      company: String(data.name || slug),
      city: j.city || loc.city || null,
      countryCode: (loc.countryCode || "").toLowerCase() || (String(j.country || "").toLowerCase() === "france" ? "fr" : null),
      remote: j.telecommuting === true || j.telecommuting === "true",
      url: j.url || `https://apply.workable.com/j/${j.shortcode}`,
      postedAt: j.published_on || j.created_at || null,
      html: j.description || null,
      employment: j.employment_type || null,
    };
  });
}

async function listRecruitee(slug: string): Promise<Candidate[] | null> {
  const data = await getJson(`https://${encodeURIComponent(slug)}.recruitee.com/api/offers/`);
  if (!data || !Array.isArray(data.offers)) return null;
  return data.offers
    .filter((o: any) => !o.status || o.status === "published")
    .map((o: any) => ({
      id: String(o.id),
      title: String(o.title || ""),
      company: String(o.company_name || slug),
      city: o.city || null,
      countryCode: String(o.country_code || "").toLowerCase() || null,
      remote: Boolean(o.remote),
      url: o.careers_url || `https://${slug}.recruitee.com/o/${o.slug}`,
      postedAt: o.published_at ? new Date(o.published_at.replace(" UTC", "Z").replace(" ", "T")).toISOString() : null,
      html: [o.description, o.requirements].filter(Boolean).join("\n"),
      employment: o.employment_type_code || null,
    }));
}

async function listSmartRecruiters(id: string): Promise<Candidate[] | null> {
  const out: Candidate[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const data = await getJson(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(id)}/postings?limit=100&offset=${offset}`
    );
    if (!data || !Array.isArray(data.content)) return offset === 0 ? null : out;
    for (const p of data.content) {
      out.push({
        id: String(p.id),
        title: String(p.name || ""),
        company: String(p.company?.name || id),
        city: p.location?.city || null,
        countryCode: String(p.location?.country || "").toLowerCase() || null,
        remote: Boolean(p.location?.remote),
        url: `https://jobs.smartrecruiters.com/${encodeURIComponent(id)}/${p.id}`,
        postedAt: p.releasedDate || null,
        html: null, // fetched only for kept jobs (one call each)
        employment: p.typeOfEmployment?.label || null,
      });
    }
    if (out.length >= (data.totalFound ?? 0) || data.content.length < 100) break;
  }
  return out;
}

async function smartRecruitersDetails(id: string, jobId: string): Promise<{ html: string; url?: string }> {
  const d = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(id)}/postings/${jobId}`);
  const s = d?.jobAd?.sections || {};
  const html = [s.companyDescription, s.jobDescription, s.qualifications, s.additionalInformation]
    .map((x: any) => (x?.text ? `${x.title ? `<h3>${x.title}</h3>` : ""}${x.text}` : ""))
    .join("\n");
  return { html, url: d?.postingUrl || d?.applyUrl };
}

const COUNTRY_NAMES: Record<string, string> = {
  france: "fr", belgium: "be", belgique: "be", luxembourg: "lu", switzerland: "ch", suisse: "ch",
  germany: "de", allemagne: "de", austria: "at", netherlands: "nl", "pays-bas": "nl", spain: "es",
  espagne: "es", portugal: "pt", italy: "it", italie: "it", ireland: "ie", "united kingdom": "gb",
  "royaume-uni": "gb", denmark: "dk", sweden: "se", norway: "no", finland: "fi", poland: "pl",
  "czech republic": "cz", czechia: "cz", greece: "gr", romania: "ro", estonia: "ee", lithuania: "lt",
};

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function xmlTag(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? decodeXml(m[1]).trim() : null;
}

async function listTeamtailor(slug: string): Promise<Candidate[] | null> {
  const res = await fetch(`https://${encodeURIComponent(slug)}.teamtailor.com/jobs.rss`, {
    headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const xml = await res.text();
  const company = xmlTag(xml.split("<item>")[0], "title") || slug;
  return xml.split("<item>").slice(1).map((raw) => {
    const item = raw.split("</item>")[0];
    const places = Array.from(item.matchAll(/<tt:location>([\s\S]*?)<\/tt:location>/g)).map((m) => ({
      city: xmlTag(m[1], "tt:city"),
      cc: COUNTRY_NAMES[(xmlTag(m[1], "tt:country") || "").toLowerCase()] || null,
    }));
    const place = places.find((p) => p.cc === "fr") || places[0] || { city: null, cc: null };
    const link = xmlTag(item, "link") || "";
    return {
      id: link.match(/\/jobs\/(\d+)/)?.[1] || xmlTag(item, "guid") || link,
      title: xmlTag(item, "title") || "",
      company: company.replace(/\s*-\s*(jobs|careers|carrières|emplois).*$/i, ""),
      city: place.city,
      countryCode: place.cc,
      remote: (xmlTag(item, "remoteStatus") || "") === "fully",
      url: link,
      postedAt: (() => {
        const d = new Date(xmlTag(item, "pubDate") || "");
        return isNaN(d.getTime()) ? null : d.toISOString();
      })(),
      html: xmlTag(item, "description"),
      employment: null,
    };
  });
}

const LISTERS: Record<ExtraProvider, (slug: string) => Promise<Candidate[] | null>> = {
  workable: listWorkable,
  recruitee: listRecruitee,
  smartrecruiters: listSmartRecruiters,
  teamtailor: listTeamtailor,
};

const LABEL: Record<ExtraProvider, string> = {
  workable: "Workable",
  recruitee: "Recruitee",
  smartrecruiters: "SmartRecruiters",
  teamtailor: "Teamtailor",
};

function formatLocation(c: Candidate): string {
  const cc = (c.countryCode || "").toLowerCase();
  const place = [c.city, cc === "fr" ? "France" : cc.toUpperCase()].filter(Boolean).join(", ");
  return c.remote ? `${place || "Europe"} (Remote)` : place || "France";
}

function isLocationOk(c: Candidate): boolean {
  const cc = (c.countryCode || "").toLowerCase();
  if (cc === "fr") return true;
  return Boolean(c.remote) && EUROPE_COUNTRY_CODES.has(cc);
}

/** Splits "workable:acme" into a provider and a slug; plain "acme" means every provider. */
export function parseCompanyEntry(entry: string): { providers: ExtraProvider[]; slug: string } {
  const m = entry.trim().match(/^([a-z]+)\s*:\s*(.+)$/i);
  if (m && (EXTRA_ATS_PROVIDERS as readonly string[]).includes(m[1].toLowerCase())) {
    return { providers: [m[1].toLowerCase() as ExtraProvider], slug: m[2].trim() };
  }
  return { providers: [...EXTRA_ATS_PROVIDERS], slug: entry.trim() };
}

/**
 * Jobs of one company on SmartRecruiters / Recruitee / Workable that match the queries and are
 * located in France (or remote from Europe). Returns [] when the company is not found.
 */
export async function fetchExtraAtsCompanyJobs(entry: string, queries: string[]): Promise<ScrapedJob[]> {
  const { providers, slug } = parseCompanyEntry(entry);
  if (!slug) return [];
  for (const provider of providers) {
    try {
      const all = await LISTERS[provider](provider === "smartrecruiters" ? slug : slug.toLowerCase());
      if (!all || all.length === 0) continue;
      const kept = all.filter((c) => isLocationOk(c) && titleMatchesQueries(c.title, queries));
      console.log(
        `[${LABEL[provider]}] '${slug}': ${all.length} job(s), ${kept.length} in France/remote Europe matching the queries.`
      );
      const jobs: ScrapedJob[] = [];
      for (const c of kept) {
        let html = c.html || "";
        let url = c.url;
        if (provider === "smartrecruiters") {
          const d = await smartRecruitersDetails(slug, c.id).catch(() => ({ html: "", url: undefined }));
          html = d.html;
          url = d.url || url;
        }
        jobs.push({
          job_id: `${provider}_${slug.toLowerCase()}_${c.id}`,
          company: c.company,
          job_title: c.title,
          location: formatLocation(c),
          level: "Not specified",
          provider,
          description: convertHtmlToMarkdown(html) || `${c.title} at ${c.company}`,
          posted_at: c.postedAt || new Date().toISOString(),
          workplace_type: c.remote ? "remote" : null,
          application_url: url,
        } as ScrapedJob);
      }
      return jobs;
    } catch (err: any) {
      console.warn(`[${LABEL[provider]}] Error fetching '${slug}': ${err?.message || err}`);
    }
  }
  return [];
}
