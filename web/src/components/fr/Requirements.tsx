/**
 * Fork addition: "Demande : Bac+2 · 1 an d'exp." label, read from the ad text
 * (src/lib/fr/requirements.ts), so the person sees at a glance whether the job is within reach.
 */
import { adRequirements, requirementsLabel, REQUIREMENTS_TITLE, SOFT_REQUIREMENTS_TITLE } from "@/lib/fr/requirements";

export default function Requirements({ description }: { description?: string | null }) {
  const r = adRequirements(description);
  if (!r) return null;
  return (
    <span
      title={r.soft ? SOFT_REQUIREMENTS_TITLE : REQUIREMENTS_TITLE}
      className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-800 border border-sky-200/80"
    >
      {requirementsLabel(r)}
      {r.soft ? " ?" : ""}
    </span>
  );
}
