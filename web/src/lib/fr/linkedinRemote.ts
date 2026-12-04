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
    return { ...mainConfig, location: geo.name || linkedin_remote.location, geoId: geo.geoId || "", f_WT: "2" };
  } catch (err: any) {
    console.warn(`[LinkedIn Télétravail] Réglages illisibles, recherche ignorée : ${err?.message || err}`);
    return null;
  }
}
