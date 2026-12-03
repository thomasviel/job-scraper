export interface GeoLocationItem {
  id?: string;
  name: string;
  country: string;
  geo_id: string;
  entity_type?: string;
  is_preset?: boolean;
  aliases?: string[];
}

export const PRESET_GEO_LOCATIONS: GeoLocationItem[] = [
  {
    name: "Dubai / United Arab Emirates",
    country: "United Arab Emirates",
    geo_id: "100205264",
    entity_type: "Metro / Country",
    is_preset: true,
    aliases: [
      "dubai",
      "uae",
      "dubai uae",
      "dubai / uae",
      "dubai, uae",
      "united arab emirates",
      "dxb",
      "abu dhabi",
      "sharjah",
    ],
  },
  {
    name: "Singapore",
    country: "Singapore",
    geo_id: "102454443",
    entity_type: "Country",
    is_preset: true,
    aliases: ["singapore", "sg", "singapore sg"],
  },
  {
    name: "Malaysia",
    country: "Malaysia",
    geo_id: "106604213",
    entity_type: "Country",
    is_preset: true,
    aliases: ["malaysia", "my"],
  },
  {
    name: "Kuala Lumpur",
    country: "Malaysia",
    geo_id: "104246733",
    entity_type: "Capital / Metro",
    is_preset: true,
    aliases: ["kuala lumpur", "kl", "klcc"],
  },
  {
    name: "Selangor",
    country: "Malaysia",
    geo_id: "105151591",
    entity_type: "State / Region",
    is_preset: true,
    aliases: ["selangor", "petaling jaya", "pj", "subang"],
  },
  {
    name: "India",
    country: "India",
    geo_id: "102713980",
    entity_type: "Country",
    is_preset: true,
    aliases: ["india", "in", "bharat"],
  },
  {
    name: "Greater Bengaluru Area",
    country: "India",
    geo_id: "90009633",
    entity_type: "Major Metro Hub",
    is_preset: true,
    aliases: ["bengaluru", "bangalore", "blr"],
  },
  {
    name: "Mumbai Metropolitan Region",
    country: "India",
    geo_id: "90009639",
    entity_type: "Major Metro Hub",
    is_preset: true,
    aliases: ["mumbai", "bombay", "mmr"],
  },
  {
    name: "Delhi",
    country: "India",
    geo_id: "106187582",
    entity_type: "Major Metro Hub",
    is_preset: true,
    aliases: ["delhi", "new delhi", "ncr", "gurugram", "noida"],
  },
  {
    name: "United States",
    country: "United States",
    geo_id: "103644278",
    entity_type: "Country",
    is_preset: true,
    aliases: ["united states", "us", "usa", "united states of america", "america"],
  },
  {
    name: "United Kingdom",
    country: "United Kingdom",
    geo_id: "102257491",
    entity_type: "Country",
    is_preset: true,
    aliases: ["united kingdom", "uk", "great britain", "britain", "england", "london"],
  },
  {
    name: "Canada",
    country: "Canada",
    geo_id: "101174742",
    entity_type: "Country",
    is_preset: true,
    aliases: ["canada", "ca", "toronto", "vancouver", "montreal"],
  },
  {
    name: "Australia",
    country: "Australia",
    geo_id: "101452733",
    entity_type: "Country",
    is_preset: true,
    aliases: ["australia", "au", "sydney", "melbourne", "brisbane"],
  },
  {
    name: "Japan",
    country: "Japan",
    geo_id: "101355337",
    entity_type: "Country",
    is_preset: true,
    aliases: ["japan", "jp", "tokyo"],
  },
  {
    name: "China",
    country: "China",
    geo_id: "102890883",
    entity_type: "Country",
    is_preset: true,
    aliases: ["china", "cn", "beijing", "shanghai", "shenzhen"],
  },
  {
    name: "France",
    country: "France",
    geo_id: "105015875",
    entity_type: "Country",
    is_preset: true,
    aliases: ["france", "fr"],
  },
  {
    name: "Paris, Île-de-France, France",
    country: "France",
    geo_id: "106383538",
    entity_type: "City",
    is_preset: true,
    aliases: ["paris"],
  },
  {
    name: "Worldwide / Remote",
    country: "Worldwide",
    geo_id: "92000000",
    entity_type: "Global",
    is_preset: true,
    aliases: ["worldwide", "remote", "global", "anywhere", "work from home", "wfh"],
  },
];

/**
 * Normalizes free-text location input for comparison: lowercase, accents stripped,
 * punctuation collapsed to single spaces ("Dubai / UAE" -> "dubai uae", "Île-de-France" -> "ile de france").
 */
export function normalizeLocationText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Finds the preset a location string refers to. Matching is deliberately strict: the whole input,
 * or its first comma-separated segment ("Dubai, UAE" -> "dubai"), must equal a preset name, country
 * or alias. Substring matching is never used, because short aliases ("us", "au", "in", "ca") would
 * otherwise hijack unrelated cities ("Toulouse" -> United States, "Bordeaux" -> Australia,
 * "Saint-Étienne" -> India, "Caen" -> Canada).
 */
export function findPresetLocation(locationName: string): GeoLocationItem | undefined {
  const full = normalizeLocationText(locationName);
  if (!full) return undefined;
  const firstSegment = normalizeLocationText(locationName.split(",")[0] || "");
  const candidates = new Set([full, firstSegment].filter(Boolean));

  const keysOf = (p: GeoLocationItem) =>
    [p.name, p.country, ...(p.aliases || [])].map(normalizeLocationText);

  // The full input wins over its first segment, so "Paris, France" never resolves to "France".
  return (
    PRESET_GEO_LOCATIONS.find((p) => keysOf(p).includes(full)) ||
    PRESET_GEO_LOCATIONS.find((p) => keysOf(p).some((k) => candidates.has(k)))
  );
}

/**
 * Resolves a given location string and optional existing Geo ID against known presets and aliases.
 *
 * Rules:
 * 1. An exact preset match (name, country or alias, accent/punctuation-insensitive) wins.
 * 2. Otherwise an explicit Geo ID (e.g. picked from LinkedIn's location search) is kept as-is.
 * 3. The stale Singapore default Geo ID (102454443) is discarded for non-Singapore locations so
 *    LinkedIn's guest API does not scope the query to Singapore.
 * 4. Unknown locations without a Geo ID keep their name and an empty Geo ID: LinkedIn then searches
 *    by the location text alone.
 */
export function resolveGeoLocation(
  locationName?: string | null,
  existingGeoId?: string | number | null
): { name: string; geoId: string; isPreset: boolean } {
  if (!locationName || typeof locationName !== "string" || !locationName.trim()) {
    return { name: "Singapore", geoId: "102454443", isPreset: true };
  }

  const trimmed = locationName.trim();
  const strGeoId = existingGeoId !== undefined && existingGeoId !== null ? String(existingGeoId).trim() : "";

  // A Geo ID that already belongs to a preset is canonicalized to that preset.
  const presetById = strGeoId ? PRESET_GEO_LOCATIONS.find((p) => p.geo_id === strGeoId) : undefined;
  const preset = findPresetLocation(trimmed);

  if (preset && (!strGeoId || strGeoId === preset.geo_id || strGeoId === "102454443")) {
    return { name: preset.name, geoId: preset.geo_id, isPreset: true };
  }

  const isSingapore = normalizeLocationText(trimmed).split(" ").includes("singapore") || normalizeLocationText(trimmed) === "sg";
  if (!isSingapore && strGeoId === "102454443") {
    return { name: trimmed, geoId: "", isPreset: false };
  }

  if (strGeoId) {
    return { name: trimmed, geoId: strGeoId, isPreset: Boolean(presetById && presetById.name === trimmed) };
  }

  return { name: trimmed, geoId: "", isPreset: false };
}
