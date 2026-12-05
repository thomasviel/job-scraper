import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { createSupabaseStaticClient } from "@/utils/supabase/server";
import { ADMIN_LOGIN, SESSION_COOKIE, readSession, userLogin } from "@/lib/fr/auth";

export const dynamic = "force-dynamic";

/**
 * Fork addition: access log, for the admin account only (src/lib/fr/auth.ts).
 * Lists logins, failed logins, logouts and visits: date, account, device type. Nothing else.
 */

interface Row {
  id: number;
  at: string;
  kind: "login" | "visit" | "failed_login" | "logout";
  account: string;
  device: string | null;
}

const KIND_LABEL: Record<Row["kind"], string> = {
  visit: "Visite",
  login: "Connexion",
  logout: "Déconnexion",
  failed_login: "Échec de connexion",
};

const KIND_CLASS: Record<Row["kind"], string> = {
  visit: "bg-sky-50 text-sky-800",
  login: "bg-emerald-50 text-emerald-800",
  logout: "bg-slate-100 text-slate-700",
  failed_login: "bg-rose-50 text-rose-800",
};

const fmt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

export default async function AccessLogPage() {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (session?.role !== "admin") notFound();

  const { data, error } = await createSupabaseStaticClient()
    .from("fr_access_log")
    .select("id, at, kind, account, device")
    .order("at", { ascending: false })
    .limit(300);
  const rows = (data || []) as Row[];
  const person = userLogin();
  const lastOf = (kinds: Row["kind"][]) => rows.find((r) => r.account === person && kinds.includes(r.kind));
  const lastVisit = lastOf(["visit", "login"]);
  const failures = rows.filter((r) => r.kind === "failed_login" && Date.now() - Date.parse(r.at) < 7 * 86_400_000).length;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6" data-no-translate>
      <div>
        <h1 className="text-xl font-bold text-slate-900">Journal des connexions</h1>
        <p className="mt-1 text-sm text-slate-500">
          Connexions et visites (une visite = un retour sur le site après 30 min d&apos;absence). Rien n&apos;est enregistré
          sur ce qui est fait dans l&apos;application, ni l&apos;adresse IP.
        </p>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Journal illisible ({error.message}). La migration de la base a-t-elle été appliquée ?
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Dernière visite de « {person} »</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {lastVisit ? `${fmt(lastVisit.at)} · ${lastVisit.device ?? ""}` : "Aucune pour l'instant"}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Échecs de connexion (7 jours)</p>
              <p className={`mt-1 text-sm font-semibold ${failures > 5 ? "text-rose-700" : "text-slate-900"}`}>{failures}</p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2">Date</th>
                  <th className="px-4 py-2">Compte</th>
                  <th className="px-4 py-2">Événement</th>
                  <th className="px-4 py-2 hidden sm:table-cell">Appareil</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      Rien pour l&apos;instant.
                    </td>
                  </tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2 whitespace-nowrap text-slate-700">{fmt(r.at)}</td>
                    <td className="px-4 py-2 font-medium text-slate-900">{r.account === ADMIN_LOGIN ? "admin (toi)" : r.account}</td>
                    <td className="px-4 py-2">
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${KIND_CLASS[r.kind]}`}>{KIND_LABEL[r.kind]}</span>
                    </td>
                    <td className="px-4 py-2 hidden sm:table-cell text-slate-500">{r.device}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
