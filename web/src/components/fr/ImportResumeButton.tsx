"use client";

/**
 * Fork addition: import a PDF resume from the Resume Studio. Upstream only offers this in the
 * setup wizard, where it is tied to saving the search preferences. Reuses
 * /api/setup/upload-resume (AI parsing, then saved as the base resume), and asks before
 * replacing the current resume.
 */
import { useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";

export default function ImportResumeButton() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/setup/upload-resume", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
      window.location.reload();
    } catch (err: any) {
      setError(`Import impossible : ${err?.message || err}`);
      setBusy(false);
      reset();
    }
  };

  return (
    <div className="flex items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          setError(null);
          setFile(e.target.files?.[0] ?? null);
        }}
      />
      {file ? (
        <>
          <span className="text-xs text-gray-700 max-w-[16rem] truncate" title={file.name}>
            {busy ? `Lecture de « ${file.name} » par l'IA…` : `Remplacer le CV actuel par « ${file.name} » ?`}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={upload}
            className="flex py-1.5 px-3 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 rounded-lg shadow-xs items-center gap-1.5 cursor-pointer"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Importer</span>
          </button>
          {!busy && (
            <button
              type="button"
              onClick={reset}
              className="py-1.5 px-3 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg cursor-pointer"
            >
              Annuler
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex py-1.5 px-3.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg shadow-xs items-center gap-1.5 cursor-pointer"
          title="Remplace le CV de référence par un CV au format PDF, lu par l'IA"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Importer un CV (PDF)</span>
        </button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </div>
  );
}
