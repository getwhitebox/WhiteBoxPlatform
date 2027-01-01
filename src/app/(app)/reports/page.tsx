// Revenue report: by month, quarter, year to date, full year or any dates.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatMoney } from "@/lib/format";
import { LINE_KIND_LABELS } from "@/lib/labels";
import { periodFor } from "@/lib/revenue";
import { canBill } from "@/server/invoices";
import { revenueReport } from "@/server/revenue";
import { canManageSettings } from "@/server/permissions";
import { todayIn } from "@/server/rentals";
import { btn, Card, EmptyState, PageHeader } from "@/components/ui";
import { PeriodNav, periodUrl, ReportTabs, UNIT_TITLES } from "./period-nav";
import { RevenueChart } from "./revenue-chart";

const TOP = 10;

export const metadata = { title: "Revenue report" };

type Query = { view?: string; on?: string; from?: string; to?: string; count?: string };

export default async function RevenuePage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await requireSession();
  if (!canBill(session)) redirect("/");
  const q = await searchParams;
  const today = todayIn(session.company.timeZone);
  const p = periodFor(q, today);
  const basis = q.count === "invoiced" ? "invoiced" : "received";
  const report = await revenueReport(session, p.from, p.to);
  const side = report[basis];

  const tiles = [
    { key: "received", title: "Money received", data: report.received, one: "payment", hint: "What customers actually paid you" },
    { key: "invoiced", title: "Invoiced", data: report.invoiced, one: "invoice", hint: "What you billed, paid or not" },
  ] as const;
  const top = side.customers.slice(0, TOP);
  const others = side.customers.slice(TOP);
  const cell = "py-2 pl-3 text-right tabular-nums";
  const rows = report.buckets.filter((b) => report.received.byBucket.get(b.key) || report.invoiced.byBucket.get(b.key));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Revenue"
        subtitle="Sales tax is left out of every amount, because it goes to the state."
        actions={
          <Link href="/invoices/sales-tax" className={btn.secondary}>
            Sales tax report
          </Link>
        }
      />

      <ReportTabs current="revenue" period={p} finance={canManageSettings(session)} />

      <PeriodNav path="/reports" period={p} today={today} extra={{ count: basis }} />

      <nav aria-label="What to count" className="grid gap-3 sm:grid-cols-2">
        {tiles.map((t) => (
          <Link
            key={t.key}
            href={periodUrl("/reports", p, { count: t.key })}
            aria-current={basis === t.key ? "true" : undefined}
            className={`rounded-2xl bg-white p-4 shadow-sm sm:p-5 dark:bg-zinc-900 ${basis === t.key ? "ring-2 ring-brand" : "ring-1 ring-zinc-200 hover:bg-zinc-50 dark:ring-zinc-800"}`}
          >
            <span className="flex items-center justify-between gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
              {t.title}
              <span className="font-medium text-brand-dark dark:text-[#7cc0ee]">{basis === t.key ? "Showing below" : "Show details"}</span>
            </span>
            <span className="mt-1 block text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">{formatMoney(t.data.revenueCents)}</span>
            <span className="mt-1 block text-sm text-zinc-600 dark:text-zinc-400">
              {t.hint} · {t.data.count} {t.one}
              {t.data.count === 1 ? "" : "s"}
              {t.data.taxCents !== 0 && ` · plus ${formatMoney(t.data.taxCents)} sales tax`}
            </span>
          </Link>
        ))}
      </nav>

      {side.count === 0 ? (
        <EmptyState>{basis === "received" ? "No payments were received in these dates." : "No invoices were made in these dates."}</EmptyState>
      ) : (
        <>
          <Card title={`${basis === "received" ? "Money received" : "Invoiced"}, ${UNIT_TITLES[report.unit].toLowerCase()}`}>
            <RevenueChart bars={report.buckets.map((b) => ({ ...b, cents: side.byBucket.get(b.key) ?? 0 }))} />
          </Card>

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card title="What it was for">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {side.kinds.map((k) => (
                    <tr key={k.kind}>
                      <th scope="row" className="py-2 text-left font-normal">{k.kind === "UNMATCHED" ? "Not matched to a charge" : LINE_KIND_LABELS[k.kind]}</th>
                      <td className={cell}>{formatMoney(k.cents)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-zinc-300 font-semibold dark:border-zinc-700">
                  <tr>
                    <th scope="row" className="py-2 text-left">Total</th>
                    <td className={cell}>{formatMoney(side.revenueCents)}</td>
                  </tr>
                </tfoot>
              </table>
            </Card>

            <Card title="Top customers">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {top.map((c) => (
                    <tr key={c.id}>
                      <th scope="row" className="py-2 text-left font-normal">
                        <Link href={`/customers/${c.id}`} className="underline">{c.name}</Link>
                      </th>
                      <td className={cell}>{formatMoney(c.cents)}</td>
                    </tr>
                  ))}
                  {others.length > 0 && (
                    <tr>
                      <th scope="row" className="py-2 text-left font-normal">{others.length} more</th>
                      <td className={cell}>{formatMoney(others.reduce((s, c) => s + c.cents, 0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Card>
          </div>
        </>
      )}

      {rows.length > 0 && (
        <Card title={UNIT_TITLES[report.unit]}>
          <table className="w-full text-sm">
            <thead className="text-xs text-zinc-600 dark:text-zinc-400">
              <tr>
                <th className="py-2 text-left">Date</th>
                <th className={cell}>Received</th>
                <th className={cell}>Invoiced</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map((b) => (
                <tr key={b.key}>
                  <th scope="row" className="py-2 text-left font-normal">{b.label}</th>
                  <td className={cell}>{formatMoney(report.received.byBucket.get(b.key) ?? 0)}</td>
                  <td className={cell}>{formatMoney(report.invoiced.byBucket.get(b.key) ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Only counts invoices and payments in this app. Money taken in Square without being recorded here, and refunds you give back, aren&apos;t included.
      </p>
    </div>
  );
}
