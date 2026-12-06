/**
 * Fork addition: salaries written the French way ("25 000 – 30 000 € / an", "25–30 k€").
 */
const SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", CHF: "CHF", SGD: "S$" };
const PERIODS: Record<string, string> = { year: "an", month: "mois", week: "semaine", day: "jour", hour: "heure" };

const num = (n: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(n);

export interface SalaryFields {
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  salary_period?: string | null;
}

function parts(job: SalaryFields) {
  const min = job.salary_min || null;
  const max = job.salary_max || null;
  const code = (job.salary_currency || "EUR").toUpperCase();
  return { min, max, symbol: SYMBOLS[code] ?? code, period: job.salary_period ? PERIODS[job.salary_period] ?? job.salary_period : null };
}

/** "25 000 – 30 000 € / an", "13,5 € / heure", "à partir de 40 000 € / an"; null without amount. */
export function formatSalary(job: SalaryFields): string | null {
  const { min, max, symbol, period } = parts(job);
  if (!min && !max) return null;
  const amount =
    min && max && min !== max ? `${num(min)} – ${num(max)} ${symbol}` : min && !max ? `dès ${num(min)} ${symbol}` : `${num((max ?? min)!)} ${symbol}`;
  return period ? `${amount} / ${period}` : amount;
}

/** Short form for lists: "25–30 k€", "13,5 €/h", "450 €/j". */
export function formatSalaryShort(job: SalaryFields): string | null {
  const { min, max, symbol } = parts(job);
  if (!min && !max) return null;
  const unit = job.salary_period === "hour" ? "/h" : job.salary_period === "day" ? "/j" : job.salary_period === "month" ? "/mois" : "";
  const big = (min ?? max)! >= 1000;
  const v = (n: number) => (big ? num(Math.round(n / 100) / 10) : num(n));
  const range = min && max && min !== max ? `${v(min)}–${v(max)}` : v((min ?? max)!);
  return `${range} ${big ? "k" : ""}${symbol}${unit}`;
}
