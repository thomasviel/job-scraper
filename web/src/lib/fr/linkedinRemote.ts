/**
 * Fork addition: second LinkedIn search for fully remote jobs in a wider area (default: all of France).
 * The main LinkedIn search covers one city (e.g. Toulouse), so a 100 % remote job posted by a company
 * in Paris or Lyon never shows up there. This search reuses the same queries with LinkedIn's
 * "Remote" workplace filter (f_WT=2) only.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LinkedInConfig } from "@/lib/scraper/types";
import { resolveGeoLocation } from "@/lib/setup/geoLocations";
import { loadFrSourceSettings } from "@/lib/fr/config";

/** Returns the LinkedIn config of the remote-only search, or null when it is turned off. */
export async function loadLinkedInRemoteConfig(
  supabase: SupabaseClient,
  mainConfig: LinkedInConfig
): Promise<LinkedInConfig | null> {
  try {
    const { linkedin_remote } = await loadFrSourceSettings(supabase);
    if (!linkedin_remote.enabled) {
      console.log("[LinkedIn Télétravail] Recherche 100 % télétravail désactivée dans les réglages.");
      return null;
    }
    const geo = resolveGeoLocation(linkedin_remote.location, null);
    // An unknown place resolves without a geoId: LinkedIn then searches by the location text alone.
    return { ...mainConfig, location: geo.name || linkedin_remote.location, geoId: geo.geoId || "", f_WT: "2", distanceMiles: undefined };
  } catch (err: any) {
    console.warn(`[LinkedIn Télétravail] Réglages illisibles, recherche ignorée : ${err?.message || err}`);
    return null;
  }
}

/**
 * Radius of the main LinkedIn search, in miles, from the distance filter (max_km around center_town).
 * Null when the distance filter is off: LinkedIn then uses its own default.
 */
export async function linkedInDistanceMiles(supabase: SupabaseClient): Promise<number | null> {
  try {
    const { filters } = await loadFrSourceSettings(supabase);
    if (!filters.distance_enabled || !filters.max_km) return null;
    return Math.max(5, Math.round(filters.max_km / 1.609));
  } catch {
    return null;
  }
}
