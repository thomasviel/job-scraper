/**
 * Fork addition: second opinion of the AI on jobs the filters hid while their title still matches
 * the person's searches ("suspects", see src/lib/fr/hiddenJobs.ts). Each suspect is read once; the
 * verdict is shown to the admin on /admin/ecartees. Nothing is put back automatically.
 *
 *   npx tsx scripts/review-hidden-jobs.ts [--limit 5]
 */
import fs from "fs";
import path from "path";
import dotenv from "dotenv";

const webEnv = path.resolve(process.cwd(), ".env.local");
const rootEnv = path.resolve(process.cwd(), "..", ".env.local");
if (fs.existsSync(webEnv)) dotenv.config({ path: webEnv });
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

import { createSupabaseStaticClient } from "../src/utils/supabase/server";
import { callLLM, formatResumeToText } from "../src/lib/llm";
import { reasonLabel } from "../src/lib/fr/hiddenJobs";

function json(text: string): any {
  const m = text.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : null;
}

async function main() {
  const i = process.argv.indexOf("--limit");
  const limit = i > 0 ? Math.max(1, Number(process.argv[i + 1]) || 5) : 5;
  const supabase = createSupabaseStaticClient();

  const { data: jobs, error } = await supabase
    .from("jobs")
    .select("job_id, job_title, company, location, description, fr_hidden_reason")
    .eq("fr_hidden_suspect", true)
    .eq("is_interested", false)
    .is("fr_ai_checked_at", null)
    .order("fr_hidden_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.warn(`[Second avis] Lecture impossible (migration pas encore appliquée ?) : ${error.message}`);
    return;
  }
  if (!jobs?.length) {
    console.log("[Second avis] Aucune offre écartée à vérifier.");
    return;
  }

  const { data: settings } = await supabase
    .from("app_settings")
    .select("llm_api_key, llm_model, llm_provider, llm_base_url, linkedin_search_queries, dream_job_profile")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!settings?.llm_api_key) {
    console.log("[Second avis] Pas de clé d'IA configurée : ignoré.");
    return;
  }
  const { data: resume } = await supabase.from("base_resume").select("resume_data").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { loadFrSourceSettings } = await import("../src/lib/fr/config");
  const excluded = (await loadFrSourceSettings(supabase)).filters.excluded_title_words;
  const profile = [
    `Recherches de la personne : ${((settings.linkedin_search_queries as string[]) || []).join(", ")}`,
    `Mots qu'elle a volontairement exclus des titres : ${excluded.join(", ")}`,
    settings.dream_job_profile ? `Profil souhaité : ${JSON.stringify(settings.dream_job_profile).slice(0, 1500)}` : "",
    resume?.resume_data ? `CV (extrait) :\n${formatResumeToText(resume.resume_data).slice(0, 3000)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  for (const job of jobs) {
    const prompt = `${profile}

Une offre a été écartée automatiquement par un filtre (${reasonLabel(job.fr_hidden_reason)}).
Offre : ${job.job_title} — ${job.company ?? "?"} — ${job.location ?? "?"}
Annonce (extrait) :
${(job.description || "(pas de texte)").slice(0, 3000)}

Les mots exclus sont des choix volontaires : une offre qui porte vraiment sur une technologie, un métier ou un type de contrat exclu est bien écartée (par exemple « Développeur .NET / Angular » quand « .NET » est exclu).
Le filtre s'est trompé seulement si le mot exclu apparaît dans le titre sans que le poste porte sur lui (par exemple « Fullstack Engineer – Agentic Platform » pour un poste fullstack classique quand « Agentic » est exclu), ou si le poste correspond clairement au métier recherché malgré ce mot.
Le filtre s'est-il trompé ?
Réponds uniquement en JSON : {"relevant": true|false, "why": "une phrase courte en français, qui parle de « la personne » (jamais « le candidat » ni « la candidate »)"}`;
    try {
      const raw = await callLLM({
        prompt,
        temperature: 0.1,
        jsonMode: true,
        apiKeyOverride: settings.llm_api_key,
        modelOverride: settings.llm_model || undefined,
        providerOverride: settings.llm_provider || undefined,
        baseUrlOverride: settings.llm_base_url || null,
      });
      const parsed = json(raw);
      if (!parsed || typeof parsed.relevant !== "boolean") throw new Error("réponse illisible");
      const verdict = `${parsed.relevant ? "relevant" : "not_relevant"}: ${String(parsed.why || "").slice(0, 240)}`;
      await supabase.from("jobs").update({ fr_ai_verdict: verdict, fr_ai_checked_at: new Date().toISOString() }).eq("job_id", job.job_id);
      console.log(`  ${parsed.relevant ? "⚠ pertinente" : "✓ bien écartée"} : ${job.job_title} @ ${job.company ?? "?"} — ${parsed.why ?? ""}`);
    } catch (err: any) {
      console.warn(`  ! ${job.job_title} : ${err?.message || err}`);
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
}

main().catch((err) => {
  console.warn(`[Second avis] ${err?.message || err}`);
});
