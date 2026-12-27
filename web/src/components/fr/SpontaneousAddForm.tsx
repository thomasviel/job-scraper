"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

/** Fork: adds a company to contact for a spontaneous application. */
export default function SpontaneousAddForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ company: "", field: "", location: "", url: "", description: "" });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/jobs/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          spontaneous: true,
          company: form.company.trim(),
          title: `Candidature spontanée — ${form.field.trim() || "stage"}`,
          location: form.location.trim(),
          url: form.url.trim() || undefined,
          description: form.description.trim() || "Entreprise ajoutée à la main pour une candidature spontanée.",
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Erreur ${res.status}`);
      setForm({ company: "", field: "", location: "", url: "", description: "" });
      setOpen(false);
      router.refresh();
    } catch (err: any) {
      setError(err?.message || "L'ajout a échoué.");
    } finally {
      setBusy(false);
    }
  }

  const input = "w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none";
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-rose-700"
      >
        <Plus size={15} /> Ajouter une entreprise
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl border border-zinc-200 bg-white p-4 sm:grid-cols-2">
      <input required placeholder="Entreprise *" value={form.company} onChange={set("company")} className={input} />
      <input placeholder="Domaine (ex. stage illustration)" value={form.field} onChange={set("field")} className={input} />
      <input required placeholder="Ville *, ex. Rennes (35)" value={form.location} onChange={set("location")} className={input} />
      <input type="url" placeholder="Site de l'entreprise" value={form.url} onChange={set("url")} className={input} />
      <textarea placeholder="Ce que fait l'entreprise, pourquoi la contacter" value={form.description} onChange={set("description")} rows={3} className={`${input} sm:col-span-2`} />
      {error && <p className="text-sm text-red-600 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy} className="rounded-lg bg-rose-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-60">
          {busy ? "Ajout en cours (notation par l'IA)…" : "Ajouter"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-zinc-300 px-3.5 py-2 text-sm text-zinc-700">
          Annuler
        </button>
      </div>
    </form>
  );
}
