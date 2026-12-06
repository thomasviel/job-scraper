import Link from "next/link";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { isAdminRequest } from "@/lib/fr/adminSession";

/**
 * Fork addition: admin-only status strip on the home page: last successful run of each task
 * (from automation_runs), errors of the last run, failed logins, and hidden jobs to check.
 */

const TASKS: { label: string; match: RegExp; maxHours: number }[] = [
  { label: "E-mails", match: /^Email Alerts/, maxHours: 8 },
  { label: "Toutes les sources", match: /^Daily Job Scraper/, maxHours: 30 },
  { label: "Sources françaises", match: /^French Sources/, maxHours: 30 },
  { label: "Notation", match: /^AI Job Scorer/, maxHours: 30 },
  { label: "Gestion des offres", match: /^Job Expiration/, maxHours: 30 },
];

function ago(iso: string): string {
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  if (h < 1) return `il y a ${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `il y a ${Math.round(h)} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

export default async function AdminStatus() {
  if (!(await isAdminRequest())) return null;
  const supabase = createSupabaseStaticClient();
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();

  const [runs, failures, suspects] = await Promise.all([
    supabase
      .from("automation_runs")
      .select("workflow_name, status, started_at, error_count, error_message")
      .gte("started_at", since)
      .order("started_at", { ascending: false })
      .limit(400),
    supabase.from("fr_access_log").select("id", { count: "exact", head: true }).eq("kind", "failed_login").gte("at", dayAgo),
    supabase
      .from("jobs")
      .select("fr_ai_verdict")
      .eq("fr_hidden_suspect", true)
      .eq("is_interested", false)
      .gte("fr_hidden_at", new Date(Date.now() - 14 * 86_400_000).toISOString()),
  ]);

  const rows = (runs.data || []) as { workflow_name: string; status: string; started_at: string; error_count: number | null; error_message: string | null }[];
  const tasks = TASKS.map((t) => {
    const mine = rows.filter((r) => t.match.test(r.workflow_name || ""));
    const lastOk = mine.find((r) => r.status === "success" || r.status === "warning");
    const last = mine[0];
    const late = !lastOk || Date.now() - Date.parse(lastOk.started_at) > t.maxHours * 3_600_000;
    const failed = last && last.status !== "success" && last.status !== "warning" && last.status !== "running";
    const issue = failed ? last.error_message || "échec" : last?.error_count ? `${last.error_count} erreur(s) au dernier passage` : null;
    return { ...t, lastOk, late, issue };
  });
  const failedLogins = failures.count ?? 0;
  const s = (suspects.data || []) as { fr_ai_verdict: string | null }[];
  const relevant = s.filter((x) => x.fr_ai_verdict?.startsWith("relevant")).length;
  const pending = s.filter((x) => !x.fr_ai_verdict).length;
  const anyWarning = tasks.some((t) => t.late || t.issue) || failedLogins >= 10 || relevant > 0;

  return (
    <div
      data-no-translate
      className={`max-w-7xl mx-auto mt-4 px-4 sm:px-6 lg:px-8`}
    >
      <div className={`rounded-xl border px-4 py-3 text-xs ${anyWarning ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
        <p className="font-semibold text-slate-700">Admin</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
          {tasks.map((t) => (
            <span key={t.label} className={t.late || t.issue ? "font-semibold text-amber-800" : ""} title={t.issue ?? undefined}>
              {t.label} : {t.lastOk ? ago(t.lastOk.started_at) : "pas depuis 7 j"}
              {t.late ? " ⚠" : ""}
              {t.issue ? ` (${t.issue.slice(0, 60)})` : ""}
            </span>
          ))}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
          <span className={failedLogins >= 10 ? "font-semibold text-amber-800" : ""}>Échecs de connexion (24 h) : {failedLogins}</span>
          <Link href="/admin/ecartees" className={`underline ${relevant > 0 ? "font-semibold text-amber-800" : ""}`}>
            Offres écartées à vérifier : {relevant} jugée{relevant > 1 ? "s" : ""} pertinente{relevant > 1 ? "s" : ""} par l&apos;IA
            {pending ? `, ${pending} en attente` : ""}
          </Link>
        </div>
      </div>
    </div>
  );
}
