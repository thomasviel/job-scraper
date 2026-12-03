import { NextResponse } from "next/server";
import type { GeoLocationItem } from "@/lib/setup/geoLocations";

export const dynamic = "force-dynamic";

const LINKEDIN_GEO_TYPEAHEAD_URL = "https://www.linkedin.com/jobs-guest/api/typeaheadHits";

// LinkedIn rate-limits this endpoint (HTTP 429), so successful lookups are cached in memory.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; locations: GeoLocationItem[] }>();

interface LinkedInTypeaheadHit {
  id?: string;
  type?: string;
  displayName?: string;
}

/**
 * Looks up any city, region, metro area or country through LinkedIn's public (guest) location
 * typeahead, so users can pick a location and its Geo ID instead of copying the ID by hand.
 * GET /api/setup/locations/search?q=Toulouse
 */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") || "").trim();
  if (q.length < 2) {
    return NextResponse.json({ locations: [] });
  }

  const cacheKey = q.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json({ locations: cached.locations, cached: true });
  }

  const url = new URL(LINKEDIN_GEO_TYPEAHEAD_URL);
  url.searchParams.set("typeaheadType", "GEO");
  url.searchParams.set("geoTypes", "POPULATED_PLACE,ADMIN_DIVISION_2,MARKET_AREA,COUNTRY_REGION");
  url.searchParams.set("query", q.slice(0, 100));

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "Accept-Language": req.headers.get("accept-language") || "fr-FR,fr;q=0.9,en;q=0.8",
        "User-Agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });

    if (!res.ok) {
      return NextResponse.json({ locations: [], error: `LinkedIn location search failed (${res.status}).` });
    }

    const hits = (await res.json()) as LinkedInTypeaheadHit[];
    const locations: GeoLocationItem[] = (Array.isArray(hits) ? hits : [])
      .filter((h) => h.id && h.displayName && /^\d+$/.test(h.id))
      .slice(0, 10)
      .map((h) => {
        const parts = h.displayName!.split(",").map((p) => p.trim());
        return {
          name: h.displayName!,
          country: parts.length > 1 ? parts[parts.length - 1] : h.displayName!,
          geo_id: h.id!,
          entity_type: "LinkedIn",
          is_preset: false,
        };
      });

    if (cache.size > 500) cache.clear();
    cache.set(cacheKey, { at: Date.now(), locations });
    return NextResponse.json({ locations });
  } catch (err: any) {
    return NextResponse.json({ locations: [], error: err?.message || "LinkedIn location search failed." });
  }
}
