import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { isAdminRequest } from "@/lib/fr/adminSession";
import { reasonFamily, reasonLabel } from "@/lib/fr/hiddenJobs";
import RestoreButton from "./RestoreButton";

export const dynamic = "force-dynamic";

/**
 * Fork addition: jobs hidden by the filters, with the reason, for the admin only.
 * Suspects (title still matching the person's searches) come first, with the AI's opinion.
 */

interface Row {
  job_id: string;
  job_title: string | null;
  company: string | null;
  location: string | null;
  provider: string | null;
  application_url: string | null;
  fr_hidden_reason: string | null;
  fr_hidden_at: string | null;
  fr_hidden_suspect: boolean | null;
  fr_ai_verdict: string | null;
}

const fmt = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
    : "";

function verdict(v: string | null): { label: string; cls: string; why: string } | null {
  if (!v) return null;
  const [kind, ...why] = v.split(":");
  return kind === "relevant"
    ? { label: "L'IA pense que l'offre est pertinente", cls: "bg-amber-50 text-amber-800 border-amber-200", why: why.join(":").trim() }
    : { label: "L'IA confirme : bien écartée", cls: "bg-slate-50 text-slate-600 border-slate-200", why: why.join(":").trim() };
}

export default async function HiddenJobsPage({ searchParams }: { searchParams: Promise<{ raison?: string }> }) {
  if (!(await isAdminRequest())) notFound();
  const { raison } = await searchParams;

  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const { data, error } = await createSupabaseStaticClient()
    .from("jobs")
    .select("job_id, job_title, company, location, provider, application_url, fr_hidden_reason, fr_hidden_at, fr_hidden_suspect, fr_ai_verdict")
    .eq("is_interested", false)
    .not("fr_hidden_reason", "is", null)
    .neq("fr_hidden_reason", "restored")
    .gte("fr_hidden_at", since)
    .order("fr_hidden_at", { ascending: false })
    .limit(500);
  const all = (data || []) as Row[];

  const weekAgo = Date.now() - 7 * 86_400_000;
  const counts = new Map<string, number>();
  for (const r of all) {
    if (!r.fr_hidden_at || Date.parse(r.fr_hidden_at) < weekAgo) continue;
    const f = reasonFamily(r.fr_hidden_reason);
    counts.set(f, (counts.get(f) || 0) + 1);
  }
  const familyLabel = (f: string) => (f === "distance" ? "Trop loin" : f === "remote" ? "Sans télétravail" : reasonLabel(f));

  const rows = raison ? all.filter((r) => reasonFamily(r.fr_hidden_reason) === raison) : all;
  // Suspects the AI confirmed as rightly hidden go back with the others.
  const toCheck = (r: Row) => Boolean(r.fr_hidden_suspect) && !r.fr_ai_verdict?.startsWith("not_relevant");
  const suspects = rows.filter(toCheck);
  const others = rows.filter((r) => !toCheck(r));

  const Item = ({ r }: { r: Row }) => {
    const v = verdict(r.fr_ai_verdict);
    return (
      <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <a href={`/jobs/${encodeURIComponent(r.job_id)}`} className="font-semibold text-slate-900 hover:underline">
            {r.job_title}
          </a>
          <p className="text-xs text-slate-500">
            {[r.company, r.location, r.provider, fmt(r.fr_hidden_at)].filter(Boolean).join(" · ")}
          </p>
          <p className="mt-1 text-xs font-medium text-rose-700">{reasonLabel(r.fr_hidden_reason)}</p>
          {v && (
            <p className={`mt-1 inline-block rounded border px-2 py-0.5 text-xs ${v.cls}`}>
              {v.label}
              {v.why ? ` : ${v.why}` : ""}
            </p>
          )}
          {r.fr_hidden_suspect && !v && <p className="mt-1 text-xs text-slate-500">En attente du second avis de l&apos;IA.</p>}
        </div>
        <div className="shrink-0">
          <RestoreButton jobId={r.job_id} />
        </div>
      </li>
    );
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6" data-no-translate>
      <div>
        <h1 className="text-xl font-bold text-slate-900">Offres écartées par les filtres</h1>
        <p className="mt-1 text-sm text-slate-500">
          Les 14 derniers jours. « Remettre » replace l&apos;offre dans la liste de la personne ; les filtres ne la masqueront plus.
          Les offres écartées avec « Pas pour moi » n&apos;apparaissent pas ici.
        </p>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Liste illisible ({error.message}). La migration de la base a-t-elle été appliquée ?
        </p>
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Offres écartées par filtre (7 jours)</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link href="/admin/ecartees" className={`rounded-full border px-3 py-1 text-xs ${!raison ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200"}`}>
                Toutes ({all.length})
              </Link>
              {[...counts.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([f, n]) => (
                  <Link
                    key={f}
                    href={`/admin/ecartees?raison=${encodeURIComponent(f)}`}
                    className={`rounded-full border px-3 py-1 text-xs ${raison === f ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 text-slate-700"}`}
                  >
                    {familyLabel(f)} : {n}
                  </Link>
                ))}
            </div>
          </div>

          <section className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900">À vérifier ({suspects.length})</h2>
            <p className="text-xs text-slate-500">Écartées par un mot du titre ou le télétravail, alors que le titre contient un mot recherché par la personne.</p>
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-amber-200 bg-white">
              {suspects.length === 0 && <li className="px-4 py-4 text-sm text-slate-500">Rien à vérifier.</li>}
              {suspects.map((r) => (
                <Item key={r.job_id} r={r} />
              ))}
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900">Autres offres écartées ({others.length})</h2>
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
              {others.length === 0 && <li className="px-4 py-4 text-sm text-slate-500">Aucune.</li>}
              {others.map((r) => (
                <Item key={r.job_id} r={r} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
