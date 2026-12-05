/**
 * Fork addition: the "message du jour" on the home page, when enabled in
 * Settings > French sources (src/lib/fr/dailyBoost.ts). Renders nothing otherwise, or on error.
 */
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { loadFrSourceSettings } from "@/lib/fr/config";
import { getDailyBoost, parisDay } from "@/lib/fr/dailyBoost";
import DailyBoostCard from "./DailyBoostCard";

export default async function DailyBoost() {
  try {
    const supabase = createSupabaseStaticClient();
    const settings = await loadFrSourceSettings(supabase);
    if (!settings.daily_boost.enabled) return null;
    const boost = await getDailyBoost(supabase);
    return <DailyBoostCard boost={boost} day={parisDay().date} />;
  } catch (err: any) {
    console.warn(`[DailyBoost] ${err?.message || err}`);
    return null;
  }
}
