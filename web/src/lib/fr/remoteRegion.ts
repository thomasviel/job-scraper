/**
 * Fork addition: location filter for remote job feeds (RemoteOK).
 *
 * RemoteOK has no region filter: its feed mixes "US Only", US cities, "EMEA", "Europe",
 * European cities and empty locations. The allowed locations are a setting
 * (Settings > Search > French sources > Remote jobs), Europe by default. A job is kept when its
 * location contains one of them, or says worldwide when that option is on. Empty or vague
 * locations ("Remote") are dropped: most of them turn out to be US-only.
 */
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { DEFAULT_FR_SOURCE_SETTINGS, loadFrSourceSettings, type RemoteLocationSettings } from "./config";

const WORLDWIDE = ["worldwide", "anywhere", "global", "international", "world wide"];

/** Region-level names: when one of them is allowed and present, the location is not a lookalike. */
const REGION_WORDS = ["europe", "european", "eu", "eea", "emea", "cet", "cest"];

/** Non-European places whose names contain a European city name ("Paris, Texas", "London, Ontario"). */
const LOOKALIKE_HINTS = ["texas", "tx", "kentucky", "ontario", "united states", "usa", "us only"];

function normalize(value: string): string {
  return ` ${value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

export type LocationFilter = (location: string | null | undefined) => boolean;

export function buildRemoteLocationFilter(settings: RemoteLocationSettings): LocationFilter {
  if (!settings.filter_enabled) return () => true;
  const allowed = settings.allowed_locations.map(normalize).filter((t) => t.trim());
  const worldwide = settings.keep_worldwide ? WORLDWIDE.map(normalize) : [];
  // A lookalike hint the user explicitly allowed (e.g. "USA") must not reject anything.
  const hints = LOOKALIKE_HINTS.map(normalize).filter((h) => !allowed.includes(h));
  const regions = REGION_WORDS.map(normalize).filter((r) => allowed.includes(r));

  return (location) => {
    const loc = normalize(location || "");
    if (!loc.trim()) return false;
    if (worldwide.some((t) => loc.includes(t))) return true;
    if (!allowed.some((t) => loc.includes(t))) return false;
    if (regions.some((r) => loc.includes(r))) return true; // "USA or Europe"
    return !hints.some((h) => loc.includes(h)); // "Paris, Texas"
  };
}

/** Loads the setting from Supabase; falls back to the default (Europe) if it cannot be read. */
export async function loadRemoteLocationFilter(): Promise<LocationFilter> {
  let settings = DEFAULT_FR_SOURCE_SETTINGS.remote;
  try {
    settings = (await loadFrSourceSettings(createSupabaseStaticClient())).remote;
  } catch (err: any) {
    console.warn(`[RemoteOK] Location filter settings unavailable, using Europe default: ${err?.message || err}`);
  }
  console.log(
    settings.filter_enabled
      ? `[RemoteOK] Location filter: ${settings.allowed_locations.length} allowed location(s)${settings.keep_worldwide ? " + worldwide" : ""}.`
      : "[RemoteOK] Location filter disabled: all countries kept."
  );
  return buildRemoteLocationFilter(settings);
}
