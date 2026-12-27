import Link from "next/link";
import { ExternalLink, MapPin } from "lucide-react";
import { getSpontaneousCompanies, getJobsTabCounts, ACTIVE_UNAPPLIED_STATUSES } from "@/lib/supabase/queries";
import JobsNavigationHeader from "@/components/jobs/JobsNavigationHeader";
import SpontaneousAddForm from "@/components/fr/SpontaneousAddForm";
import type { Job } from "@/types";

/** Fork: companies to contact for a spontaneous application (no published offer). */
export default async function SpontaneousPage() {
  const [companies, tabCounts] = await Promise.all([getSpontaneousCompanies(), getJobsTabCounts()]);
  const contacted = (j: Job) => Boolean(j.application_date) || !ACTIVE_UNAPPLIED_STATUSES.includes(j.status || "new");
  const todo = companies.filter((j) => !contacted(j) && j.is_active !== false);
  const done = companies
    .filter(contacted)
    .sort((a, b) => String(b.application_date || "").localeCompare(String(a.application_date || "")));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <JobsNavigationHeader
        activeTab="spontaneous"
        tabCounts={tabCounts}
        currentPage={1}
        title="Candidatures spontanées"
        subtitle={`Entreprises à contacter sans offre publiée (${todo.length} à contacter, ${done.length} contactées)`}
      />
      <p className="mb-4 text-sm text-zinc-600">
        Ouvrez une entreprise pour préparer le CV adapté et la lettre de motivation, puis cliquez sur « J'ai postulé »
        quand le message est envoyé : elle passe dans « Contactées ».
      </p>
      <SpontaneousAddForm />
      <Section title="À contacter" jobs={todo} empty="Toutes les entreprises de la liste ont été contactées." />
      <Section title="Contactées" jobs={done} empty="Aucune entreprise contactée pour l'instant." contacted />
    </div>
  );
}

function Section({ title, jobs, empty, contacted = false }: { title: string; jobs: Job[]; empty: string; contacted?: boolean }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-zinc-500">
        {title} ({jobs.length})
      </h2>
      {jobs.length === 0 ? (
        <p className="text-sm text-zinc-500">{empty}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {jobs.map((j) => {
            const lines = (j.description || "").split(/\n\n+/);
            const about = lines.find((l) => !/^Vérifié le|^Candidature spontanée/.test(l)) || "";
            return (
              <li key={j.job_id} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/jobs/${j.job_id}`} className="font-semibold text-zinc-900 hover:text-indigo-700">
                    {j.company}
                  </Link>
                  {typeof j.resume_score === "number" && (
                    <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600">
                      {j.resume_score} %
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">{j.job_title.replace(/^Candidature spontanée\s*[—-]\s*/i, "")}</p>
                <p className="mt-1 flex items-center gap-1 text-xs text-zinc-500">
                  <MapPin size={12} /> {j.location}
                </p>
                {about && <p className="mt-2 line-clamp-3 text-sm text-zinc-700">{about}</p>}
                <div className="mt-3 flex items-center gap-3 text-xs">
                  <Link href={`/jobs/${j.job_id}`} className="font-medium text-indigo-600 hover:underline">
                    Préparer la candidature
                  </Link>
                  {j.application_url && (
                    <a href={j.application_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-800">
                      Site <ExternalLink size={11} />
                    </a>
                  )}
                  {contacted && j.application_date && (
                    <span className="ml-auto text-emerald-700">
                      Envoyée le {new Date(j.application_date).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export const dynamic = "force-dynamic";
