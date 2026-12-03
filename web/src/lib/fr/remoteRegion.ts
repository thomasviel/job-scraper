/**
 * Fork addition: keep only remote jobs that can be held from France / Europe.
 *
 * RemoteOK has no region filter: its feed mixes "US Only", US cities, "EMEA", "Europe",
 * European cities and empty locations. A job is kept only when its location names a European
 * region, country or major city, or says it is open worldwide. Empty or vague locations
 * ("Remote") are dropped: most of them turn out to be US-only.
 *
 * REMOTE_ALLOWED_REGIONS=any disables the filter.
 */

const WORLDWIDE = ["worldwide", "anywhere", "global", "international", "world wide"];

const EUROPE_REGIONS = [
  "europe", "european", "eu", "eea", "emea", "cet", "cest", "western europe",
  "europa", "europe only", "eu only",
];

const EUROPE_COUNTRIES = [
  "france", "germany", "deutschland", "allemagne", "spain", "espana", "espagne", "portugal",
  "italy", "italia", "italie", "belgium", "belgique", "belgie", "netherlands", "nederland",
  "pays bas", "holland", "luxembourg", "switzerland", "suisse", "schweiz", "austria",
  "osterreich", "autriche", "ireland", "irlande", "united kingdom", "uk", "england",
  "scotland", "wales", "royaume uni", "great britain", "denmark", "danmark", "sweden",
  "sverige", "suede", "norway", "norge", "norvege", "finland", "suomi", "finlande", "iceland",
  "poland", "polska", "pologne", "czech", "czechia", "slovakia", "hungary", "romania",
  "bulgaria", "greece", "croatia", "slovenia", "serbia", "estonia", "latvia", "lithuania",
  "ukraine", "malta", "cyprus", "monaco", "andorra",
];

const EUROPE_CITIES = [
  "paris", "toulouse", "lyon", "marseille", "bordeaux", "nantes", "lille", "montpellier",
  "nice", "rennes", "strasbourg", "grenoble", "sophia antipolis", "london", "manchester",
  "edinburgh", "dublin", "berlin", "munich", "munchen", "hamburg", "frankfurt", "cologne",
  "amsterdam", "rotterdam", "brussels", "bruxelles", "antwerp", "madrid", "barcelona",
  "valencia", "lisbon", "lisboa", "porto", "milan", "milano", "rome", "roma", "turin",
  "zurich", "geneva", "geneve", "lausanne", "basel", "bern", "vienna", "wien", "prague",
  "warsaw", "krakow", "wroclaw", "budapest", "bucharest", "sofia", "athens", "copenhagen",
  "stockholm", "oslo", "helsinki", "tallinn", "riga", "vilnius", "zagreb", "ljubljana",
  "belgrade", "kyiv", "kiev",
];

function normalize(value: string): string {
  return ` ${value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

const ALLOWED_TERMS = [...WORLDWIDE, ...EUROPE_REGIONS, ...EUROPE_COUNTRIES, ...EUROPE_CITIES].map(
  (t) => normalize(t)
);

/** Locations that mention a European term but are really elsewhere (e.g. "Paris, Texas"). */
const NON_EUROPE_HINTS = [" texas ", " tx ", " kentucky ", " ontario ", " united states ", " usa ", " us only "].map(
  (t) => t
);

export function isRemoteFilterDisabled(): boolean {
  return (process.env.REMOTE_ALLOWED_REGIONS || "").trim().toLowerCase() === "any";
}

export function isEuropeCompatibleLocation(location: string | null | undefined): boolean {
  if (isRemoteFilterDisabled()) return true;
  const loc = normalize(location || "");
  if (!loc.trim()) return false;
  if (!ALLOWED_TERMS.some((term) => loc.includes(term))) return false;
  // "Paris, Texas" / "London, Ontario": a European name inside a non-European location,
  // unless Europe itself is also named ("USA or Europe").
  const namesEuropeRegion = EUROPE_REGIONS.concat(WORLDWIDE).some((t) => loc.includes(normalize(t)));
  if (!namesEuropeRegion && NON_EUROPE_HINTS.some((h) => loc.includes(h))) return false;
  return true;
}
