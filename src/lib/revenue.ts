// Date ranges and money splitting for the revenue report. No database here,
// so the rules can be tested on their own. Days are "YYYY-MM-DD" strings.

export const VIEWS = ["month", "quarter", "ytd", "year", "custom"] as const;
export type View = (typeof VIEWS)[number];
export type Period = { view: View; from: string; to: string; label: string; prev?: string; next?: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (y: number, m: number, d: number) => iso(new Date(Date.UTC(y, m, d)));
const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
export const longDay = (s: string) => fmt(s, { month: "short", day: "numeric", year: "numeric" });

/** A real calendar day in a sensible year, or null. */
export function parseDay(s: string | undefined): string | null {
  if (!s || !/^20\d\d-\d\d-\d\d$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && iso(d) === s ? s : null;
}

/** Works out the dates to report. `on` is any day inside the wanted period. */
export function periodFor(q: { view?: string; on?: string; from?: string; to?: string }, today: string): Period {
  const view = VIEWS.find((v) => v === q.view) ?? "month";
  if (view === "custom") {
    const a = parseDay(q.from) ?? `${today.slice(0, 7)}-01`;
    const b = parseDay(q.to) ?? (a > today ? a : today);
    const [from, to] = a <= b ? [a, b] : [b, a];
    return { view, from, to, label: from === to ? longDay(from) : `${longDay(from)} – ${longDay(to)}` };
  }
  const on = parseDay(q.on) ?? today;
  const [y, m] = [Number(on.slice(0, 4)), Number(on.slice(5, 7)) - 1];
  const steps = (prev: string, next: string) => ({ prev, next: next <= today ? next : undefined });
  if (view === "month") return { view, from: day(y, m, 1), to: day(y, m + 1, 0), label: fmt(on, { month: "long", year: "numeric" }), ...steps(day(y, m - 1, 1), day(y, m + 1, 1)) };
  if (view === "quarter") {
    const s = m - (m % 3);
    return { view, from: day(y, s, 1), to: day(y, s + 3, 0), label: `Quarter ${s / 3 + 1}, ${y}`, ...steps(day(y, s - 3, 1), day(y, s + 3, 1)) };
  }
  const years = steps(`${y - 1}-01-01`, `${y + 1}-01-01`);
  if (view === "year") return { view, from: `${y}-01-01`, to: `${y}-12-31`, label: `Full year ${y}`, ...years };
  // Year to date: January 1 to today's date, in whichever year is chosen.
  const to = today.endsWith("02-29") ? day(y, 2, 0) : `${y}${today.slice(4)}`;
  return { view, from: `${y}-01-01`, to, label: `${y} year to date`, ...years };
}

/** Chart bars: days for up to 45 days, months up to 2 years, then years. */
export function bucketsFor(from: string, to: string) {
  const [a, b] = [new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`)];
  const days = Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
  const unit = days <= 45 ? "day" : months <= 24 ? "month" : "year";
  const list: { key: string; label: string; short: string }[] = [];
  if (unit === "day")
    for (let i = 0; i < days; i++) {
      const key = iso(new Date(a.getTime() + i * 86400000));
      list.push({ key, label: longDay(key), short: String(Number(key.slice(8))) });
    }
  else if (unit === "month")
    for (let i = 0; i < months; i++) {
      const d = day(a.getUTCFullYear(), a.getUTCMonth() + i, 1);
      list.push({ key: d.slice(0, 7), label: fmt(d, { month: "long", year: "numeric" }), short: fmt(d, { month: "short" }) });
    }
  else for (let y = a.getUTCFullYear(); y <= b.getUTCFullYear(); y++) list.push({ key: String(y), label: String(y), short: String(y) });
  return { unit: unit as "day" | "month" | "year", list, keyOf: (d: string) => d.slice(0, unit === "day" ? 10 : unit === "month" ? 7 : 4) };
}

/**
 * The day money came in. A payment typed in by hand is stored as a plain date
 * (midnight UTC), which is already the right day; online payments are moments
 * and are read in the company's time zone.
 */
export function receivedDay(at: Date, timeZone: string): string {
  if (at.getTime() % 86400000 === 0) return iso(at);
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Splits an amount by weights, to the exact cent. Weights add up to `whole`. */
function split(amount: number, weights: number[], whole: number): number[] {
  const parts = weights.map((w) => Math.trunc((amount * w) / whole));
  const biggest = weights.reduce((best, w, i) => (Math.abs(w) > Math.abs(weights[best]) ? i : best), 0);
  parts[biggest] += amount - parts.reduce((s, p) => s + p, 0);
  return parts;
}

/**
 * Splits each payment across what the invoice was for, so sales tax stays out
 * of revenue. Working from the running total means a fully paid invoice always
 * adds up exactly, however many payments it took. The last part is money
 * beyond the charges (an overpayment, or an invoice that was voided).
 */
export function splitPayments(weights: number[], payments: number[]): number[][] {
  const paid = payments.reduce((s, p) => s + p, 0);
  const charged = weights.reduce((s, w) => s + w, 0);
  const whole = Math.max(charged, paid);
  if (whole <= 0) return payments.map((p) => [...weights.map(() => 0), p]);
  const all = [...weights, whole - charged];
  let running = 0;
  let before = all.map(() => 0);
  return payments.map((p) => {
    running += p;
    const now = split(running, all, whole);
    const part = now.map((n, i) => n - before[i]);
    before = now;
    return part;
  });
}
