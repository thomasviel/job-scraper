/**
 * Fork addition: Indeed job alert e-mails (jobalert.indeed.com).
 *
 * Each job card has the title link, then the company, the town, labels ("Candidature simplifiée",
 * salary) and the age ("il y a 7 jours"). Indeed's terms forbid automated reads of its site and
 * its pages are bot-protected, so only the e-mail is read: no job page, no description, and no
 * e-mail link is ever opened (they are tracking or paid-ad click links).
 *
 * Organic jobs carry their Indeed id (jk=...): the saved link is fr.indeed.com/viewjob?jk=<id>.
 * Sponsored jobs (pagead/clk) carry only an opaque ad token: their id is a hash of title, company
 * and town, and the saved link is an Indeed search for that title and company.
 */
import * as cheerio from "cheerio";
import { createHash } from "crypto";
import type { ScrapedJob } from "@/lib/scraper/types";

export const INDEED_PROVIDER = "indeed";

export function isIndeedEmail(from: string): boolean {
  return /@(?:[\w-]+\.)*indeed\.com\b/i.test(from);
}

export interface IndeedEmailJob {
  /** Indeed job key (jk), or "h" + hash for sponsored jobs. */
  id: string;
  /** True when id is the real Indeed job key. */
  hasJobKey: boolean;
  title: string;
  company: string | null;
  location: string | null;
  labels: string[];
  salary: string | null;
  /** Days since publication, from "il y a N jours" (0 for today). */
  ageDays: number | null;
}

const clean = (s: string) => s.replace(/[\s​]+/g, " ").trim();

function jobKey(href: string): string | null {
  try {
    const url = new URL(href);
    if (!/(^|\.)indeed\.com$/i.test(url.hostname)) return null;
    const jk = url.searchParams.get("jk") || url.searchParams.get("vjk");
    return jk && /^[a-f0-9]{16}$/i.test(jk) ? jk.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isJobLink(href: string): boolean {
  return /^https?:\/\/[a-z.]*indeed\.com\/(rc\/clk|pagead\/clk|viewjob|m\/viewjob)/i.test(href);
}

function ageInDays(text: string): number | null {
  const t = text.toLowerCase();
  if (/aujourd'hui|à l'instant|publiée? (?:à l'instant|aujourd)|just posted|today/.test(t)) return 0;
  if (/\bhier\b/.test(t)) return 1;
  const m = t.match(/il y a\s+(\d+)\+?\s*jours?/) || t.match(/(\d+)\+?\s*days? ago/);
  return m ? Number(m[1]) : null;
}

/** Lists the jobs of an Indeed alert e-mail (HTML body). */
export function parseIndeedEmail(html: string): IndeedEmailJob[] {
  const $ = cheerio.load(html);
  const jobs = new Map<string, IndeedEmailJob>();

  // Headings and paragraphs in document order: the paragraphs after a job title, up to the next
  // heading, are its company, town, labels and age (they sit in several nested tables).
  const nodes = $("h2, p").toArray();
  nodes.forEach((node, i) => {
    if (node.tagName !== "h2") return;
    const a = $(node).find("a[href]").first();
    const href = a.attr("href") || "";
    if (!isJobLink(href)) return;
    const title = clean(a.text());
    if (!title) return;

    const texts: string[] = [];
    for (let k = i + 1; k < nodes.length && nodes[k].tagName !== "h2" && texts.length < 8; k++) {
      const t = clean($(nodes[k]).text());
      if (t) texts.push(t);
    }
    const ageIndex = texts.findIndex((t) => ageInDays(t) !== null);
    // Text after the age belongs to the e-mail footer, not to this job.
    const own = ageIndex >= 0 ? texts.slice(0, ageIndex + 1) : texts.slice(0, 4);
    const age = ageIndex >= 0 ? texts[ageIndex] : null;
    const rest = own.filter((t) => t !== age);
    const company = rest[0] ?? null;
    const location = rest[1] ?? null;
    const extras = rest.slice(2);
    const salary = extras.find((t) => /€|eur\b/i.test(t)) ?? null;
    const labels = extras.filter((t) => t !== salary);

    const jk = jobKey(href);
    const id =
      jk ??
      "h" +
        createHash("sha1")
          .update([title, company, location].map((v) => (v || "").toLowerCase()).join("|"))
          .digest("hex")
          .slice(0, 16);
    if (jobs.has(id)) return;
    jobs.set(id, { id, hasJobKey: Boolean(jk), title, company, location, labels, salary, ageDays: age ? ageInDays(age) : null });
  });
  return [...jobs.values()];
}

/** Turns the jobs of one e-mail into jobs to save. `received` dates the "il y a N jours". */
export function indeedEmailJobsToScraped(listed: IndeedEmailJob[], received: Date | null): ScrapedJob[] {
  const base = received ?? new Date();
  return listed.map((j) => {
    const search = new URLSearchParams({ q: [j.title, j.company].filter(Boolean).join(" "), ...(j.location ? { l: j.location } : {}) });
    return {
      job_id: `${INDEED_PROVIDER}_${j.id}`,
      provider: INDEED_PROVIDER,
      job_title: j.title,
      company: j.company,
      location: j.location ? (/\bfrance\b/i.test(j.location) ? j.location : `${j.location}, France`) : null,
      level: null,
      description: [
        [...j.labels, j.salary].filter(Boolean).length ? `**${[...j.labels, j.salary].filter(Boolean).join(" · ")}**` : null,
        "Offre reçue par une alerte e-mail Indeed.",
        j.hasJobKey
          ? "_Pas de texte d'annonce dans l'e-mail : le détail est sur le lien de l'annonce._"
          : "_Offre sponsorisée, sans texte dans l'e-mail : le lien ouvre une recherche Indeed sur ce poste._",
      ]
        .filter(Boolean)
        .join("\n\n"),
      posted_at: j.ageDays !== null ? new Date(base.getTime() - j.ageDays * 86_400_000).toISOString() : null,
      salary_min: null,
      salary_max: null,
      salary_currency: null,
      salary_period: null,
      workplace_type: null,
      application_url: j.hasJobKey
        ? `https://fr.indeed.com/viewjob?jk=${j.id}`
        : `https://fr.indeed.com/jobs?${search.toString()}`,
    };
  });
}
