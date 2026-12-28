import { NextResponse } from "next/server";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import {
  FrSourceSettings,
  loadFrSourceSettings,
  normalizeFrSourceSettings,
  saveFrSourceSettings,
} from "@/lib/fr/config";

export const dynamic = "force-dynamic";

/** The App Key is never sent back to the browser; only whether one is stored. */
function toPublic(settings: FrSourceSettings) {
  const { app_key, ...rest } = settings.adzuna;
  return {
    adzuna: {
      ...rest,
      app_key: "",
      has_app_key: Boolean(app_key),
      env_credentials: Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
    },
    remote: settings.remote,
    companies: settings.companies,
    ats: settings.ats,
    linkedin_remote: settings.linkedin_remote,
    filters: settings.filters,
    daily_boost: settings.daily_boost,
    adecco: settings.adecco,
  };
}

export async function GET() {
  try {
    const supabase = createSupabaseStaticClient();
    const settings = await loadFrSourceSettings(supabase);
    return NextResponse.json(toPublic(settings));
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to load French sources settings." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const supabase = createSupabaseStaticClient();
    const current = await loadFrSourceSettings(supabase);
    const incoming = normalizeFrSourceSettings(body);

    // Empty App Key field = keep the stored key. clear_app_key = remove it.
    const appKey = body?.adzuna?.clear_app_key
      ? ""
      : incoming.adzuna.app_key || current.adzuna.app_key;

    const saved = await saveFrSourceSettings(supabase, {
      ...incoming,
      // A request without "adzuna" (a save of another section) keeps the stored Adzuna settings.
      adzuna:
        body?.adzuna === undefined
          ? current.adzuna
          : { ...incoming.adzuna, app_key: appKey, last_run_at: current.adzuna.last_run_at },
      // A request without "remote" (older client) keeps the stored remote settings.
      remote: body?.remote === undefined ? current.remote : incoming.remote,
      companies: body?.companies === undefined ? current.companies : incoming.companies,
      ats: body?.ats === undefined ? current.ats : incoming.ats,
      linkedin_remote: body?.linkedin_remote === undefined ? current.linkedin_remote : incoming.linkedin_remote,
      filters: body?.filters === undefined ? current.filters : incoming.filters,
      daily_boost: body?.daily_boost === undefined ? current.daily_boost : incoming.daily_boost,
      adecco: body?.adecco === undefined ? current.adecco : incoming.adecco,
    });
    return NextResponse.json(toPublic(saved));
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to save French sources settings." }, { status: 500 });
  }
}
