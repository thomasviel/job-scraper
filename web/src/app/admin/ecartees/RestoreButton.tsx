"use client";

import { useState } from "react";

/** Fork addition: "Remettre dans sa liste" on /admin/ecartees. */
export default function RestoreButton({ jobId }: { jobId: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  if (state === "done") return <span className="text-xs font-semibold text-emerald-700">Remise dans la liste</span>;
  return (
    <button
      type="button"
      disabled={state === "busy"}
      onClick={async () => {
        setState("busy");
        const res = await fetch("/api/admin/restore-job", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ job_id: jobId }),
        }).catch(() => null);
        setState(res?.ok ? "done" : "error");
      }}
      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
    >
      {state === "busy" ? "…" : state === "error" ? "Échec, réessayer" : "Remettre"}
    </button>
  );
}
