// Shared by the reports: which report, and which dates.
import Link from "next/link";
import { longDay, type Period, type View } from "@/lib/revenue";
import { fieldClass } from "@/components/form-fields";
import { btn } from "@/components/ui";

const VIEW_LABELS: [View, string][] = [
  ["month", "Month"],
  ["quarter", "Quarter"],
  ["ytd", "Year to date"],
  ["year", "Full year"],
  ["custom", "Choose dates"],
];
const STEP_NAMES = { month: "month", quarter: "quarter", ytd: "year", year: "year", custom: "" };
export const UNIT_TITLES = { day: "Day by day", month: "Month by month", year: "Year by year" };

type Params = Record<string, string | undefined>;
const link = (path: string, params: Params) => `${path}?${new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])))}`;
/** The same dates, for a link to this or another report. */
export const periodParams = (p: Period): Params => (p.view === "custom" ? { view: p.view, from: p.from, to: p.to } : { view: p.view, on: p.from });
export const periodUrl = (path: string, p: Period, extra: Params = {}) => link(path, { ...extra, ...periodParams(p) });

export function ReportTabs({ current, period, finance }: { current: "revenue" | "cash-flow" | "transactions"; period?: Period; finance: boolean }) {
  if (!finance) return null;
  const to = (path: string) => (period ? periodUrl(path, period) : path);
  const tabs = [
    { key: "revenue", label: "Revenue", href: to("/reports") },
    { key: "cash-flow", label: "Cash flow & profit", href: to("/reports/cash-flow") },
    { key: "transactions", label: "Transactions", href: "/reports/transactions" },
  ];
  return (
    <nav aria-label="Reports" className="flex gap-4 border-b sm:gap-6 border-zinc-300 dark:border-zinc-700">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? "page" : undefined}
          className="-mb-px inline-flex min-h-11 items-center border-b-3 border-transparent text-sm font-semibold whitespace-nowrap text-zinc-600 hover:text-brand-dark aria-[current=page]:border-brand aria-[current=page]:text-brand-dark dark:text-zinc-400"
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function PeriodNav({ path, period: p, today, extra = {} }: { path: string; period: Period; today: string; extra?: Params }) {
  // Switching view stays around the same dates; a period that includes today stays on today.
  const anchor = p.from <= today && today <= p.to ? today : p.from;
  return (
    <>
      <nav aria-label="Time frame" className="flex flex-wrap gap-2">
        {VIEW_LABELS.map(([v, label]) => (
          <Link
            key={v}
            href={link(path, { view: v, ...(v === "custom" ? { from: p.from, to: p.to } : { on: anchor }), ...extra })}
            aria-current={p.view === v ? "page" : undefined}
            className={p.view === v ? btn.primary : btn.secondary}
          >
            {label}
          </Link>
        ))}
      </nav>

      {p.view === "custom" && (
        <form key={`${p.from}${p.to}`} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="view" value="custom" />
          {Object.entries(extra).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
          {(["from", "to"] as const).map((n) => (
            <label key={n} className="text-sm">
              <span className="mb-1 block text-zinc-600 dark:text-zinc-400">{n === "from" ? "First day" : "Last day"}</span>
              <input type="date" name={n} required min="2000-01-01" max="2099-12-31" defaultValue={p[n]} className={`${fieldClass} w-auto!`} />
            </label>
          ))}
          <button type="submit" className={btn.primary}>
            Show
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-50">{p.label}</h2>
          {p.view !== "custom" && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {longDay(p.from)} – {longDay(p.to)}
            </p>
          )}
        </div>
        {p.view !== "custom" && (
          <div className="flex flex-wrap gap-2">
            {p.prev && <Link href={link(path, { ...extra, view: p.view, on: p.prev })} className={btn.secondary}>← Previous {STEP_NAMES[p.view]}</Link>}
            {p.next && <Link href={link(path, { ...extra, view: p.view, on: p.next })} className={btn.secondary}>Next {STEP_NAMES[p.view]} →</Link>}
          </div>
        )}
      </div>
    </>
  );
}
