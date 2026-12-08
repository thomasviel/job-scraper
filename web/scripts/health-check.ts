/**
 * Fork addition: lists the tasks of one person that have not succeeded for too long
 * (table automation_runs). Prints one line per problem; writes them to $GITHUB_OUTPUT as
 * "problems" for the Health Check workflow, which opens or closes a GitHub issue.
 *
 *   npx tsx scripts/health-check.ts
 */
import fs from "fs";
import { createSupabaseStaticClient } from "../src/utils/supabase/server";

// Names of the GitHub workflows that are disabled (one per line, from the Health Check workflow):
// their task is not checked.
const DISABLED = (process.env.DISABLED_WORKFLOWS || "").split("\n").map((n) => n.trim()).filter(Boolean);

const TASKS: { label: string; match: RegExp; maxHours: number }[] = [
  { label: "Lecture des e-mails", match: /^Email Alerts/, maxHours: 8 },
  { label: "Collecte de toutes les sources", match: /^Daily Job Scraper/, maxHours: 30 },
  { label: "Sources françaises", match: /^French Sources/, maxHours: 30 },
  { label: "Notation des offres", match: /^AI Job Scorer/, maxHours: 30 },
  { label: "Gestion des offres", match: /^Job Expiration/, maxHours: 30 },
];

async function main() {
  const supabase = createSupabaseStaticClient();
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("automation_runs")
    .select("workflow_name, status, started_at")
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(500);
  const problems: string[] = [];
  if (error) problems.push(`Base illisible : ${error.message}`);
  for (const t of TASKS) {
    const off = DISABLED.find((n) => t.match.test(n));
    if (off) {
      console.log(`– ${t.label} : non vérifié (workflow « ${off} » désactivé)`);
      continue;
    }
    const ok = (data || []).find((r) => t.match.test(r.workflow_name || "") && (r.status === "success" || r.status === "warning"));
    const hours = ok ? (Date.now() - Date.parse(ok.started_at)) / 3_600_000 : null;
    if (hours === null) problems.push(`${t.label} : aucune réussite depuis 7 jours`);
    else if (hours > t.maxHours) problems.push(`${t.label} : dernière réussite il y a ${Math.round(hours)} h (attendu : moins de ${t.maxHours} h)`);
  }
  for (const p of problems) console.log(`⚠ ${p}`);
  if (!problems.length) console.log("✓ Toutes les tâches ont tourné récemment.");
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `problems<<EOF_PROBLEMS\n${problems.map((p) => `- ${p}`).join("\n")}\nEOF_PROBLEMS\n`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
