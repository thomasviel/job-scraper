import Link from "next/link";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { isAdminRequest } from "@/lib/fr/adminSession";

/**
 * Fork addition: admin-only status strip on the home page: last successful run of each task
 * (from automation_runs), errors of the last run, failed logins, and hidden jobs to check.
 */

// Fork: the French Sources workflow (Adzuna API) is disabled since 2026-12-07: not listed.
const TASKS: { label: string; match: RegExp; maxHours: number }[] = [
  { label: "Lecture des e-mails d'alerte", match: /^Email Alerts/, maxHours: 8 },
  { label: "Collecte (3h et 12h)", match: /^Daily Job Scraper/, maxHours: 30 },
  { label: "Notation par l'IA", match: /^AI Job Scorer/, maxHours: 30 },
  { label: "Vérification des offres expirées", match: /^Job Expiration/, maxHours: 30 },
];

/** A plain-French reading of the scraper's first error line. */
function explainError(line: string): string {
  const text = line.replace(/^\[ERROR\]\s*/, "");
  if (/429/.test(text)) {
    const source = text.match(/^\[([^\]]+)\]/)?.[1] ?? "le site";
    return `${source} a refusé trop de demandes d'affilée (limite du site), une offre n'a pas pu être lue`;
  }
  return text;
}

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
      .select("workflow_name, status, started_at, error_count, error_message, errors_list, github_run_url")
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

  const rows = (runs.data || []) as {
    workflow_name: string;
    status: string;
    started_at: string;
    error_count: number | null;
    error_message: string | null;
    errors_list: string[] | null;
    github_run_url: string | null;
  }[];
  const tasks = TASKS.map((t) => {
    const mine = rows.filter((r) => t.match.test(r.workflow_name || ""));
    const lastOk = mine.find((r) => r.status === "success" || r.status === "warning");
    const last = mine[0];
    const late = !lastOk || Date.now() - Date.parse(lastOk.started_at) > t.maxHours * 3_600_000;
    const failed = last && last.status !== "success" && last.status !== "warning" && last.status !== "running";
    const firstError = (last?.errors_list || []).find((e) => /^\[ERROR\]/.test(e)) ?? null;
    const issue = failed
      ? last.error_message || "échec"
      : last?.error_count
        ? `${last.error_count} erreur${last.error_count > 1 ? "s" : ""} au dernier passage${firstError ? ` : ${explainError(firstError)}` : ""}`
        : null;
    return { ...t, lastOk, late, issue, runUrl: issue ? last?.github_run_url ?? null : null };
  });
  const failedLogins = failures.count ?? 0;
  const s = (suspects.data || []) as { fr_ai_verdict: string | null }[];
  const relevant = s.filter((x) => x.fr_ai_verdict?.startsWith("relevant")).length;
  const pending = s.filter((x) => !x.fr_ai_verdict).length;
  const anyWarning = tasks.some((t) => t.late || t.issue) || failedLogins >= 10 || relevant > 0;

  // What needs a look, in plain words, shown first.
  const problems = [
    ...tasks.filter((t) => t.late).map((t) => `${t.label} : pas de passage réussi depuis plus de ${t.maxHours} h`),
    ...tasks.filter((t) => !t.late && t.issue).map((t) => `${t.label} : erreur au dernier passage`),
    ...(failedLogins >= 10 ? [`${failedLogins} connexions refusées en 24 h`] : []),
  ];

  return (
    <div data-no-translate className="max-w-7xl mx-auto mt-4 px-4 sm:px-6 lg:px-8">
      <div className={`rounded-xl border px-4 py-3 text-xs ${anyWarning ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
        <p className="font-semibold text-slate-700">
          Admin : tâches automatiques{" "}
          {problems.length === 0 ? (
            <span className="font-normal text-emerald-700">✓ tout fonctionne</span>
          ) : (
            <span className="text-amber-800">⚠ à regarder</span>
          )}
        </p>
        {problems.length > 0 && (
          <ul className="mt-1 list-disc pl-5 text-amber-800 font-semibold">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
          {tasks.map((t) => (
            <span key={t.label} className={t.late || t.issue ? "font-semibold text-amber-800" : ""} title={t.issue ?? undefined}>
              {t.late || t.issue ? "⚠" : "✓"} {t.label} : {t.lastOk ? `réussie ${ago(t.lastOk.started_at)}` : "aucun passage réussi depuis 7 j"}
              {t.issue ? " (" : ""}
              {t.issue && t.runUrl ? (
                <a href={t.runUrl} target="_blank" rel="noopener noreferrer" className="underline">
                  {t.issue.slice(0, 220)}
                </a>
              ) : (
                t.issue?.slice(0, 220)
              )}
              {t.issue ? ")" : ""}
            </span>
          ))}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
          <span className={failedLogins >= 10 ? "font-semibold text-amber-800" : ""}>Connexions refusées (24 h) : {failedLogins}</span>
          <Link href="/admin/ecartees" className={`underline ${relevant > 0 ? "font-semibold text-amber-800" : ""}`}>
            {relevant > 0
              ? `⚠ ${relevant} offre${relevant > 1 ? "s" : ""} masquée${relevant > 1 ? "s" : ""} par les filtres mais jugée${relevant > 1 ? "s" : ""} pertinente${relevant > 1 ? "s" : ""} par l'IA : à vérifier`
              : "Offres masquées par les filtres : aucune à vérifier"}
            {pending ? ` (${pending} en attente de l'avis de l'IA)` : ""}
          </Link>
        </div>
      </div>
    </div>
  );
}
