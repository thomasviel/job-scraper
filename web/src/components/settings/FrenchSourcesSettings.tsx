"use client";

import React, { useEffect, useState } from "react";
import { Loader2, MapPin, Save, CheckCircle2, AlertTriangle, ExternalLink, Globe2, Ban, Filter } from "lucide-react";
import {
  DEFAULT_EXCLUDED_COMPANIES,
  DEFAULT_EXCLUDED_DESCRIPTION_WORDS,
  DEFAULT_REMOTE_ALLOWED_LOCATIONS,
  SUGGESTED_EXCLUDED_TITLE_WORDS,
} from "@/lib/fr/config";

type ContractType = "permanent" | "contract" | "unknown";

interface AdzunaPublic {
  enabled: boolean;
  app_id: string;
  app_key: string;
  has_app_key: boolean;
  env_credentials: boolean;
  keywords: string[];
  required_title_words: string[];
  exclude_title_words: string[];
  where: string;
  distance_km: number;
  contract_types: ContractType[];
  full_time_only: boolean;
  max_days_old: number;
  max_results: number;
  min_hours_between_runs: number;
  last_run_at?: string | null;
}

interface RemoteSettings {
  filter_enabled: boolean;
  allowed_locations: string[];
  keep_worldwide: boolean;
}

interface AtsSettings {
  allowed_places: string[];
  keep_remote: boolean;
}

interface LinkedInRemoteSettings {
  enabled: boolean;
  location: string;
}

interface FilterSettings {
  excluded_title_words: string[];
  required_title_words?: string[];
  required_text_words?: string[];
  distance_enabled: boolean;
  center_town: string;
  max_km: number;
  keep_remote: boolean;
  keep_unknown_location: boolean;
  exclude_no_remote: boolean;
  excluded_departments?: string[];
}

interface CompanySettings {
  enabled: boolean;
  excluded_companies: string[];
  excluded_description_words: string[];
}

const CONTRACT_LABELS: Record<ContractType, string> = {
  permanent: "CDI",
  contract: "CDD / contrat",
  unknown: "Non précisé",
};

const toList = (text: string) =>
  text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

const inputClass =
  "w-full mt-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900";
const labelClass = "block text-xs font-bold text-slate-700";
const hintClass = "text-[11px] text-slate-500 mt-1";

/**
 * Settings panel for this fork's French job sources (Adzuna for now). Loads and saves on its own
 * through /api/fr-sources, independently of the main settings save bar.
 */
export function FrenchSourcesSettings() {
  const [adzuna, setAdzuna] = useState<AdzunaPublic | null>(null);
  const [keywordsText, setKeywordsText] = useState("");
  const [requiredText, setRequiredText] = useState("");
  const [excludeText, setExcludeText] = useState("");
  const [remote, setRemote] = useState<RemoteSettings | null>(null);
  const [remoteText, setRemoteText] = useState("");
  const [companies, setCompanies] = useState<CompanySettings | null>(null);
  const [companiesText, setCompaniesText] = useState("");
  const [esnWordsText, setEsnWordsText] = useState("");
  const [ats, setAts] = useState<AtsSettings | null>(null);
  const [atsText, setAtsText] = useState("");
  const [liRemote, setLiRemote] = useState<LinkedInRemoteSettings | null>(null);
  const [filters, setFilters] = useState<FilterSettings | null>(null);
  const [filterWordsText, setFilterWordsText] = useState("");
  const [requiredWordsText, setRequiredWordsText] = useState("");
  const [requiredTextWordsText, setRequiredTextWordsText] = useState("");
  const [dailyBoost, setDailyBoost] = useState<{ enabled: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const applyLoaded = (
    a: AdzunaPublic,
    r?: RemoteSettings,
    c?: CompanySettings,
    t?: AtsSettings,
    l?: LinkedInRemoteSettings,
    f?: FilterSettings,
    g?: { enabled: boolean }
  ) => {
    if (g) setDailyBoost(g);
    if (l) setLiRemote(l);
    if (f) {
      setFilters(f);
      setFilterWordsText(f.excluded_title_words.join(", "));
      setRequiredWordsText((f.required_title_words ?? []).join(", "));
      setRequiredTextWordsText((f.required_text_words ?? []).join(", "));
    }
    if (t) {
      setAts(t);
      setAtsText(t.allowed_places.join(", "));
    }
    if (c) {
      setCompanies(c);
      setCompaniesText(c.excluded_companies.join(", "));
      setEsnWordsText(c.excluded_description_words.join(", "));
    }
    if (r) {
      setRemote(r);
      setRemoteText(r.allowed_locations.join(", "));
    }
    setAdzuna(a);
    setKeywordsText(a.keywords.join("\n"));
    setRequiredText(a.required_title_words.join("\n"));
    setExcludeText(a.exclude_title_words.join("\n"));
  };

  useEffect(() => {
    fetch("/api/fr-sources")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur de chargement");
        applyLoaded(data.adzuna, data.remote, data.companies, data.ats, data.linkedin_remote, data.filters, data.daily_boost);
      })
      .catch((err) => setStatus({ ok: false, message: err.message }))
      .finally(() => setLoading(false));
  }, []);

  const update = <K extends keyof AdzunaPublic>(key: K, value: AdzunaPublic[K]) =>
    setAdzuna((prev) => (prev ? { ...prev, [key]: value } : prev));

  const toggleContract = (c: ContractType) => {
    if (!adzuna) return;
    const set = new Set(adzuna.contract_types);
    if (set.has(c)) set.delete(c);
    else set.add(c);
    update("contract_types", Array.from(set));
  };

  const handleSave = async () => {
    if (!adzuna) return;
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch("/api/fr-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adzuna: { ...adzuna, keywords: toList(keywordsText),
            required_title_words: toList(requiredText),
            exclude_title_words: toList(excludeText), },
          ...(remote ? { remote: { ...remote, allowed_locations: toList(remoteText) } } : {}),
          ...(ats ? { ats: { ...ats, allowed_places: toList(atsText) } } : {}),
          ...(liRemote ? { linkedin_remote: liRemote } : {}),
          ...(dailyBoost ? { daily_boost: dailyBoost } : {}),
          ...(filters ? { filters: { ...filters, excluded_title_words: toList(filterWordsText), required_title_words: toList(requiredWordsText), required_text_words: toList(requiredTextWordsText) } } : {}),
          ...(companies
            ? {
                companies: {
                  ...companies,
                  excluded_companies: toList(companiesText),
                  excluded_description_words: toList(esnWordsText),
                },
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur d'enregistrement");
      applyLoaded(data.adzuna, data.remote, data.companies, data.ats, data.linkedin_remote, data.filters, data.daily_boost);
      setStatus({ ok: true, message: "Sources françaises enregistrées." });
    } catch (err: any) {
      setStatus({ ok: false, message: err.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 bg-white border border-slate-200 rounded-2xl flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> Chargement des sources françaises…
      </div>
    );
  }

  if (!adzuna) {
    return (
      <div className="p-6 bg-white border border-rose-200 rounded-2xl text-sm text-rose-700">
        Sources françaises indisponibles : {status?.message}. Relancez l'application pour appliquer la migration de base de données.
      </div>
    );
  }

  const hasCredentials = Boolean(adzuna.app_id && (adzuna.has_app_key || adzuna.app_key)) || adzuna.env_credentials;

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-indigo-600" /> Sources françaises — Adzuna
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Offres d'emploi en France via l'API Adzuna (agrégateur). Un seul appel par exécution, au plus une fois
            toutes les {adzuna.min_hours_between_runs} h.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 shrink-0">
          <input
            type="checkbox"
            checked={adzuna.enabled}
            onChange={(e) => update("enabled", e.target.checked)}
            className="w-4 h-4 accent-indigo-600"
          />
          Activée
        </label>
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <div>
          <label className={labelClass}>Mots-clés de recherche (un par ligne)</label>
          <textarea
            rows={4}
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            placeholder={"secrétaire\nassistante administrative\nassistante de direction"}
            className={inputClass}
          />
          <p className={hintClass}>Adzuna renvoie les offres dont le texte contient l'un de ces mots.</p>
        </div>
        <div>
          <label className={labelClass}>L'intitulé doit contenir (un par ligne)</label>
          <textarea
            rows={4}
            value={requiredText}
            onChange={(e) => setRequiredText(e.target.value)}
            placeholder={"secrétaire\nassistant"}
            className={inputClass}
          />
          <p className={hintClass}>Facultatif. Seules les offres dont l'intitulé contient l'un de ces mots sont gardées.</p>
        </div>
        <div>
          <label className={labelClass}>Intitulés à exclure (un par ligne)</label>
          <textarea
            rows={4}
            value={excludeText}
            onChange={(e) => setExcludeText(e.target.value)}
            placeholder={"assistant de vie\nauxiliaire\nmaternelle"}
            className={inputClass}
          />
          <p className={hintClass}>Les offres dont l'intitulé contient l'un de ces mots sont ignorées.</p>
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <div className="sm:col-span-2">
          <label className={labelClass}>Ville ou secteur</label>
          <input
            type="text"
            value={adzuna.where}
            onChange={(e) => update("where", e.target.value)}
            placeholder="Segré"
            className={inputClass}
          />
          <p className={hintClass}>Vide = toute la France.</p>
        </div>
        <div>
          <label className={labelClass}>Rayon (km)</label>
          <input
            type="number"
            min={0}
            max={200}
            value={adzuna.distance_km}
            onChange={(e) => update("distance_km", Number(e.target.value))}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <div>
          <span className={labelClass}>Types de contrat</span>
          <div className="mt-2 space-y-1.5">
            {(Object.keys(CONTRACT_LABELS) as ContractType[]).map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={adzuna.contract_types.includes(c)}
                  onChange={() => toggleContract(c)}
                  className="w-4 h-4 accent-indigo-600"
                />
                {CONTRACT_LABELS[c]}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700 mt-3">
            <input
              type="checkbox"
              checked={adzuna.full_time_only}
              onChange={(e) => update("full_time_only", e.target.checked)}
              className="w-4 h-4 accent-indigo-600"
            />
            Temps plein uniquement
          </label>
        </div>
        <div>
          <label className={labelClass}>Ancienneté max. (jours)</label>
          <input
            type="number"
            min={1}
            max={90}
            value={adzuna.max_days_old}
            onChange={(e) => update("max_days_old", Number(e.target.value))}
            className={inputClass}
          />
          <label className={`${labelClass} mt-3`}>Offres par appel (max 50)</label>
          <input
            type="number"
            min={1}
            max={50}
            value={adzuna.max_results}
            onChange={(e) => update("max_results", Number(e.target.value))}
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Délai min. entre deux appels (h)</label>
          <input
            type="number"
            min={0}
            max={168}
            value={adzuna.min_hours_between_runs}
            onChange={(e) => update("min_hours_between_runs", Number(e.target.value))}
            className={inputClass}
          />
          <p className={hintClass}>
            Dernier appel :{" "}
            {adzuna.last_run_at ? new Date(adzuna.last_run_at).toLocaleString("fr-FR") : "jamais"}
          </p>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
        <div>
          <div className="flex items-center justify-between">
            <label className={labelClass}>Adzuna App ID</label>
            <a
              href="https://developer.adzuna.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-bold text-indigo-600 hover:underline inline-flex items-center gap-0.5"
            >
              developer.adzuna.com <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <input
            type="text"
            value={adzuna.app_id}
            onChange={(e) => update("app_id", e.target.value)}
            className={`${inputClass} font-mono`}
          />
        </div>
        <div>
          <label className={labelClass}>Adzuna App Key</label>
          <input
            type="password"
            value={adzuna.app_key}
            onChange={(e) => update("app_key", e.target.value)}
            placeholder={adzuna.has_app_key ? "•••••••• (enregistrée — laisser vide pour la garder)" : ""}
            autoComplete="off"
            className={`${inputClass} font-mono`}
          />
        </div>
        <p className={`${hintClass} sm:col-span-2`}>
          {hasCredentials
            ? adzuna.app_id || adzuna.has_app_key
              ? "Identifiants Adzuna enregistrés : ils servent aussi aux workflows GitHub."
              : "Identifiants trouvés dans .env.local (usage local uniquement). Enregistrez-les ici pour les workflows GitHub."
            : "Aucun identifiant Adzuna : la source ne pourra pas tourner."}
        </p>
      </div>

      {filters && (
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Filter className="w-4 h-4 text-indigo-600" /> Filtres communs (toutes les sources)
            </h3>
            <p className={hintClass}>
              S'appliquent à LinkedIn, Adzuna, aux alertes e-mail et aux autres sources. Les offres écartées sont
              enregistrées comme « Pas intéressé » : elles n'apparaissent pas, ne sont pas notées par l'IA et ne sont pas
              recollectées.
            </p>
          </div>
          <div>
            <label className={labelClass}>Mots obligatoires dans l'intitulé</label>
            <textarea
              rows={2}
              value={requiredWordsText}
              onChange={(e) => setRequiredWordsText(e.target.value)}
              placeholder="graphis, illustra, concept"
              className={inputClass}
            />
            <p className={hintClass}>
              Laisser vide pour ne pas s'en servir. Sinon, une offre est écartée si son intitulé ne contient aucun de ces
              mots. Un mot vaut pour le début d'un mot : « graphis » compte pour « graphiste » et « graphisme ».
            </p>
          </div>
          <div>
            <label className={labelClass}>Mots obligatoires dans l'intitulé ou l'annonce</label>
            <textarea
              rows={2}
              value={requiredTextWordsText}
              onChange={(e) => setRequiredTextWordsText(e.target.value)}
              placeholder="stage, stagiaire, internship"
              className={inputClass}
            />
            <p className={hintClass}>
              Laisser vide pour ne pas s'en servir. Sinon, une offre est écartée si ni son intitulé ni son texte ne
              contiennent l'un de ces mots (par exemple « stage » pour ne garder que les stages).
            </p>
          </div>
          <div>
            <label className={labelClass}>Intitulés à exclure</label>
            <textarea
              rows={2}
              value={filterWordsText}
              onChange={(e) => setFilterWordsText(e.target.value)}
              placeholder="stage, stagiaire, alternance"
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setFilterWordsText(SUGGESTED_EXCLUDED_TITLE_WORDS.join(", "))}
              className="mt-1 text-xs font-bold text-indigo-600 hover:underline"
            >
              Exclure stages, alternances et apprentissages
            </button>
            <p className={hintClass}>
              Mots entiers, sans tenir compte des majuscules ni des accents, séparés par des virgules. Pour garder
              certains titres : « Comptable sauf assistant comptable / secrétaire comptable ».
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={filters.distance_enabled}
              onChange={(e) => setFilters({ ...filters, distance_enabled: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
            Écarter les offres trop éloignées
          </label>
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Commune de référence (plusieurs : « Laval / Rennes »)</label>
              <input
                type="text"
                value={filters.center_town}
                onChange={(e) => setFilters({ ...filters, center_town: e.target.value })}
                placeholder="Segré-en-Anjou Bleu"
                disabled={!filters.distance_enabled}
                className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
              />
            </div>
            <div>
              <label className={labelClass}>Distance max. (km, à vol d'oiseau)</label>
              <input
                type="number"
                min={1}
                max={500}
                value={filters.max_km}
                onChange={(e) => setFilters({ ...filters, max_km: Number(e.target.value) })}
                disabled={!filters.distance_enabled}
                className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={filters.keep_remote}
                disabled={!filters.distance_enabled}
                onChange={(e) => setFilters({ ...filters, keep_remote: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              Garder les offres 100 % télétravail, quelle que soit la distance (si l&apos;annonce le confirme)
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={filters.keep_unknown_location}
                disabled={!filters.distance_enabled}
                onChange={(e) => setFilters({ ...filters, keep_unknown_location: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              Garder les offres sans ville précise (seulement une région ou « France »)
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              Départements exclus, même dans le rayon (numéros séparés par des virgules, ex. 44) :
              <input
                type="text"
                value={(filters.excluded_departments ?? []).join(", ")}
                disabled={!filters.distance_enabled}
                onChange={(e) =>
                  setFilters({
                    ...filters,
                    excluded_departments: e.target.value.split(/[,;\s]+/).map((c) => c.trim()).filter(Boolean),
                  })
                }
                className="w-32 rounded border border-slate-300 px-2 py-1 text-sm"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(filters.exclude_no_remote)}
                onChange={(e) => setFilters({ ...filters, exclude_no_remote: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              Masquer les offres sans télétravail (si l&apos;annonce l&apos;exclut : « 100 % présentiel », « pas de
              télétravail »). Les offres qui n&apos;en parlent pas restent, avec l&apos;étiquette « Télétravail ? ».
            </label>
          </div>
          <p className={hintClass}>
            La ville de chaque offre est localisée avec le service public geo.api.gouv.fr (seul le nom de la ville est
            envoyé). Pour les offres déjà collectées : GitHub › Actions › « Apply Job Filters ».
          </p>
        </div>
      )}

      {companies && (
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Ban className="w-4 h-4 text-indigo-600" /> Entreprises exclues (ESN, cabinets de conseil)
              </h3>
              <p className={hintClass}>
                S'applique à toutes les sources (LinkedIn, Adzuna, RemoteOK, sites carrière). Les offres concernées sont
                enregistrées comme « Pas intéressé » : elles n'apparaissent pas, ne sont pas notées par l'IA et ne sont
                pas recollectées.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 shrink-0">
              <input
                type="checkbox"
                checked={companies.enabled}
                onChange={(e) => setCompanies({ ...companies, enabled: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              Activé
            </label>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Entreprises (nom de l'entreprise)</label>
              <textarea
                rows={4}
                value={companiesText}
                onChange={(e) => setCompaniesText(e.target.value)}
                disabled={!companies.enabled}
                className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
              />
              <button
                type="button"
                disabled={!companies.enabled}
                onClick={() => setCompaniesText(DEFAULT_EXCLUDED_COMPANIES.join(", "))}
                className="mt-1 text-xs font-bold text-indigo-600 hover:underline disabled:text-slate-400 disabled:no-underline"
              >
                Remettre la liste d'ESN par défaut
              </button>
            </div>
            <div>
              <label className={labelClass}>Mots dans la description de l'offre</label>
              <textarea
                rows={4}
                value={esnWordsText}
                onChange={(e) => setEsnWordsText(e.target.value)}
                disabled={!companies.enabled}
                className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
              />
              <button
                type="button"
                disabled={!companies.enabled}
                onClick={() => setEsnWordsText(DEFAULT_EXCLUDED_DESCRIPTION_WORDS.join(", "))}
                className="mt-1 text-xs font-bold text-indigo-600 hover:underline disabled:text-slate-400 disabled:no-underline"
              >
                Remettre les mots par défaut
              </button>
            </div>
          </div>
          <p className={hintClass}>
            Mots entiers, sans tenir compte des majuscules ni des accents, séparés par des virgules. Sans effet sur les
            offres déjà collectées.
          </p>
        </div>
      )}

      {remote && (
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Globe2 className="w-4 h-4 text-indigo-600" /> Télétravail RemoteOK — lieux acceptés
              </h3>
              <p className={hintClass}>
                S'applique uniquement à la source RemoteOK (offres en télétravail du monde entier). LinkedIn, Adzuna et
                les sites carrière ne sont pas concernés. Une offre est gardée si son lieu contient l'un de ces mots ;
                les offres sans lieu précis sont écartées.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 shrink-0">
              <input
                type="checkbox"
                checked={remote.filter_enabled}
                onChange={(e) => setRemote({ ...remote, filter_enabled: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              Filtrer par lieu
            </label>
          </div>
          <textarea
            rows={4}
            value={remoteText}
            onChange={(e) => setRemoteText(e.target.value)}
            disabled={!remote.filter_enabled}
            className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
          />
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={remote.keep_worldwide}
                disabled={!remote.filter_enabled}
                onChange={(e) => setRemote({ ...remote, keep_worldwide: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              Garder aussi les offres « Worldwide » (ouvertes à tous les pays)
            </label>
            <button
              type="button"
              disabled={!remote.filter_enabled}
              onClick={() => setRemoteText(DEFAULT_REMOTE_ALLOWED_LOCATIONS.join(", "))}
              className="text-xs font-bold text-indigo-600 hover:underline disabled:text-slate-400 disabled:no-underline"
            >
              Remettre la liste Europe par défaut
            </button>
          </div>
          <p className={hintClass}>Séparez les lieux par des virgules ou des retours à la ligne. Sans effet sur les offres déjà collectées.</p>
        </div>
      )}

      {ats && (
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-600" /> Sites carrière — lieux acceptés
            </h3>
            <p className={hintClass}>
              S'applique uniquement aux sites carrière des entreprises (Réglages › Recherche › Sites carrière). Une offre
              est gardée si son lieu contient l'un de ces lieux ; « France » accepte toute la France.
            </p>
          </div>
          <textarea
            rows={2}
            value={atsText}
            onChange={(e) => setAtsText(e.target.value)}
            placeholder="France"
            className={inputClass}
          />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={ats.keep_remote}
              onChange={(e) => setAts({ ...ats, keep_remote: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
            Garder aussi les offres en 100 % télétravail (France ou Europe), où que soit l'entreprise
          </label>
          <p className={hintClass}>Séparez les lieux par des virgules ou des retours à la ligne. Sans effet sur les offres déjà collectées.</p>
        </div>
      )}

      {liRemote && (
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Globe2 className="w-4 h-4 text-indigo-600" /> LinkedIn — 100 % télétravail
            </h3>
            <p className={hintClass}>
              La recherche LinkedIn principale porte sur un seul lieu (Réglages › Recherche) : une offre en 100 %
              télétravail publiée par une entreprise d'une autre ville n'y apparaît pas. Cette seconde recherche reprend
              les mêmes intitulés, limitée au 100 % télétravail, sur la zone ci-dessous. Elle partage le quota LinkedIn du jour.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={liRemote.enabled}
              onChange={(e) => setLiRemote({ ...liRemote, enabled: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
            Chercher aussi les offres LinkedIn en 100 % télétravail
          </label>
          <input
            type="text"
            value={liRemote.location}
            onChange={(e) => setLiRemote({ ...liRemote, location: e.target.value })}
            placeholder="France"
            disabled={!liRemote.enabled}
            className={inputClass}
          />
        </div>
      )}

      {dailyBoost && (
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Message du jour</h3>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={dailyBoost.enabled}
              onChange={(e) => setDailyBoost({ enabled: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
            Afficher chaque jour sur l&apos;accueil un encouragement ou un point sur la recherche
          </label>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 pt-2">
        <div className="text-xs">
          {status && (
            <span className={`inline-flex items-center gap-1.5 font-semibold ${status.ok ? "text-emerald-700" : "text-rose-700"}`}>
              {status.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              {status.message}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-lg transition flex items-center gap-2 disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Enregistrer les sources françaises
        </button>
      </div>
    </section>
  );
}
