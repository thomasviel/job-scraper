"use client";

import { CheckCircle, ThumbsDown, ThumbsUp } from "lucide-react";

/**
 * Fork addition: the three actions of a job ("Ça m'intéresse", "Pas pour moi", "J'ai postulé"),
 * the same in the list, the detail panel and the job page.
 */
export default function JobQuickActions({
  interested,
  applied,
  busyInterest = false,
  busyApplied = false,
  onInterest,
  onApplied,
  size = "sm",
}: {
  interested: boolean | null | undefined;
  applied: boolean;
  busyInterest?: boolean;
  busyApplied?: boolean;
  onInterest: (value: boolean) => void;
  onApplied: () => void;
  size?: "sm" | "md";
}) {
  const pill = `inline-flex items-center gap-1 rounded-full border font-semibold transition-colors disabled:opacity-50 ${
    size === "md" ? "px-3 py-1.5 text-sm" : "px-2.5 py-1 text-xs"
  }`;
  const icon = size === "md" ? 14 : 12;
  return (
    <div className="flex flex-wrap gap-1.5" data-no-translate onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => onInterest(true)}
        disabled={busyInterest}
        className={`${pill} ${interested === true ? "border-blue-600 bg-blue-600 text-white" : "border-blue-200 bg-white text-blue-700 hover:bg-blue-50"}`}
      >
        <ThumbsUp size={icon} fill={interested === true ? "currentColor" : "none"} />
        Ça m&apos;intéresse
      </button>
      <button
        type="button"
        onClick={() => onInterest(false)}
        disabled={busyInterest}
        className={`${pill} ${interested === false ? "border-rose-600 bg-rose-600 text-white" : "border-rose-200 bg-white text-rose-700 hover:bg-rose-50"}`}
      >
        <ThumbsDown size={icon} fill={interested === false ? "currentColor" : "none"} />
        Pas pour moi
      </button>
      {applied ? (
        <span className={`${pill} border-emerald-600 bg-emerald-600 text-white`}>
          <CheckCircle size={icon} />
          Postulé
        </span>
      ) : (
        <button
          type="button"
          onClick={onApplied}
          disabled={busyApplied}
          className={`${pill} border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50`}
        >
          <CheckCircle size={icon} />
          {busyApplied ? "…" : "J'ai postulé"}
        </button>
      )}
    </div>
  );
}
