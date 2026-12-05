"use client";

import { useEffect, useState } from "react";
import { Laugh, Sparkles, TrendingUp, X } from "lucide-react";
import type { DailyBoost } from "@/lib/fr/dailyBoost";

const DISMISS_KEY = "fr-daily-boost-dismissed";

const LOOK = {
  joke: { title: "La blague du jour", Icon: Laugh, box: "bg-amber-50 border-amber-200 text-amber-950", icon: "bg-amber-100 text-amber-700" },
  encouragement: { title: "Le mot du jour", Icon: Sparkles, box: "bg-indigo-50 border-indigo-100 text-indigo-950", icon: "bg-indigo-100 text-indigo-600" },
  progress: { title: "Où en est la recherche", Icon: TrendingUp, box: "bg-emerald-50 border-emerald-200 text-emerald-950", icon: "bg-emerald-100 text-emerald-700" },
} as const;

/** Fork addition: the daily message card; closing it hides it until the next day. */
export default function DailyBoostCard({ boost, day }: { boost: DailyBoost; day: string }) {
  const [hidden, setHidden] = useState(true);
  const [showAnswer, setShowAnswer] = useState(false);

  // Read after mount: localStorage does not exist on the server.
  useEffect(() => {
    setHidden(window.localStorage.getItem(DISMISS_KEY) === day);
  }, [day]);

  if (hidden) return null;
  const look = LOOK[boost.kind];

  return (
    <div className={`mb-6 flex items-start gap-4 rounded-2xl border p-5 ${look.box}`} data-no-translate>
      <div className={`shrink-0 rounded-xl p-2.5 ${look.icon}`}>
        <look.Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold uppercase tracking-wider opacity-70">{look.title}</p>
        <p className="mt-1 text-sm font-medium leading-relaxed">{boost.text}</p>
        {boost.kind === "joke" &&
          (showAnswer ? (
            <p className="mt-2 text-sm font-semibold leading-relaxed">{boost.answer}</p>
          ) : (
            <button
              type="button"
              onClick={() => setShowAnswer(true)}
              className="mt-2 text-xs font-semibold underline underline-offset-2 hover:opacity-80"
            >
              Voir la réponse
            </button>
          ))}
      </div>
      <button
        type="button"
        onClick={() => {
          window.localStorage.setItem(DISMISS_KEY, day);
          setHidden(true);
        }}
        className="shrink-0 rounded-lg p-1 opacity-60 hover:bg-black/5 hover:opacity-100"
        aria-label="Masquer jusqu'à demain"
        title="Masquer jusqu'à demain"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
