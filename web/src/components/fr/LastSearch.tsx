"use client";

import { RefreshCw } from "lucide-react";

/** Fork: past this, the e-mail alerts (hourly) have missed several runs: shown in amber. */
const LATE_HOURS = 3;

const TZ = "Europe/Paris";
const dayKey = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: TZ });

/** "aujourd'hui à 14h05", "hier à 3h00", "le 5 déc. à 12h00" (Paris time). */
export function lastSearchLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).replace(":", "h");
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (dayKey(d) === dayKey(now)) return `aujourd'hui à ${time}`;
  if (dayKey(d) === dayKey(yesterday)) return `hier à ${time}`;
  return `le ${d.toLocaleDateString("fr-FR", { timeZone: TZ, day: "numeric", month: "short" })} à ${time}`;
}

/** Fork: "Dernière recherche : aujourd'hui à 14h05", amber when the searches are late. */
export default function LastSearch({ at }: { at: string | null | undefined }) {
  if (!at) return null;
  const late = (Date.now() - Date.parse(at)) / 3_600_000 > LATE_HOURS;
  return (
    <span
      suppressHydrationWarning
      title={late ? "Les recherches automatiques ont du retard." : "Heure de la dernière recherche automatique d'offres."}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
        late ? "bg-amber-50 text-amber-800 border border-amber-200/80" : "bg-zinc-100 text-zinc-600"
      }`}
    >
      <RefreshCw className={`h-3.5 w-3.5 ${late ? "text-amber-600" : "text-zinc-400"}`} />
      <span suppressHydrationWarning>Dernière recherche : {lastSearchLabel(at)}</span>
    </span>
  );
}
