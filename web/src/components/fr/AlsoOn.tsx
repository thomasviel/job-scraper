/**
 * Fork addition: "Aussi sur : HelloWork, Indeed" — the other sites that posted the same job
 * (duplicates merged when saved, src/lib/fr/dedup.ts, column jobs.fr_also_on).
 */
const LABELS: Record<string, string> = {
  linkedin: "LinkedIn",
  hellowork: "HelloWork",
  adzuna: "Adzuna",
  meteojob: "Meteojob",
  freework: "Free-Work",
  indeed: "Indeed",
  francetravail: "France Travail",
  ashby: "Ashby",
  greenhouse: "Greenhouse",
  lever: "Lever",
  teamtailor: "Teamtailor",
  workable: "Workable",
  remote_ok: "RemoteOK",
};

export function providerLabel(provider: string): string {
  return LABELS[provider] || provider.charAt(0).toUpperCase() + provider.slice(1);
}

export default function AlsoOn({ alsoOn }: { alsoOn?: unknown }) {
  const sites = (Array.isArray(alsoOn) ? alsoOn : []).filter(
    (s): s is { provider: string; url: string | null } => Boolean(s && typeof s.provider === "string")
  );
  if (sites.length === 0) return null;
  return (
    <span className="text-xs text-zinc-500">
      Aussi sur :{" "}
      {sites.map((s, i) => (
        <span key={s.provider}>
          {i > 0 && ", "}
          {s.url && /^https?:\/\//.test(s.url) ? (
            <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline">
              {providerLabel(s.provider)}
            </a>
          ) : (
            providerLabel(s.provider)
          )}
        </span>
      ))}
    </span>
  );
}
