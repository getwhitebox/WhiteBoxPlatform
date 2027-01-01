// Cash flow and estimated profit (owners and admins only).
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatMoney } from "@/lib/format";
import { longDay, periodFor } from "@/lib/revenue";
import { cashFlowReport } from "@/server/cash-flow";
import { canManageSettings } from "@/server/permissions";
import { todayIn } from "@/server/rentals";
import { btn, Card, EmptyState, PageHeader } from "@/components/ui";
import { PeriodNav, ReportTabs, UNIT_TITLES } from "../period-nav";
import { RevenueChart } from "../revenue-chart";

export const metadata = { title: "Cash flow and profit" };

const cell = "py-2 pl-3 text-right tabular-nums";

function Lines({ rows, total }: { rows: { label: string; cents: number; href?: string }[]; total: [string, number] }) {
  return (
    <table className="w-full text-sm">
      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {rows.map((r) => (
          <tr key={r.label}>
            <th scope="row" className="py-2 text-left font-normal">{r.href ? <Link href={r.href} className="underline">{r.label}</Link> : r.label}</th>
            <td className={cell}>{formatMoney(r.cents)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot className="border-t border-zinc-300 font-semibold dark:border-zinc-700">
        <tr>
          <th scope="row" className="py-2 text-left">{total[0]}</th>
          <td className={cell}>{formatMoney(total[1])}</td>
        </tr>
      </tfoot>
    </table>
  );
}

export default async function CashFlowPage({ searchParams }: { searchParams: Promise<{ view?: string; on?: string; from?: string; to?: string }> }) {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/reports");
  const today = todayIn(session.company.timeZone);
  const p = periodFor(await searchParams, today);
  const r = await cashFlowReport(session, p.from, p.to);
  const dates = `from=${p.from}&to=${p.to}`;
  const tiles = [
    { title: "Money in", cents: r.total.in, hint: "Into your bank accounts" },
    { title: "Money out", cents: r.total.out, hint: "Spent from bank accounts and cards" },
    { title: "What was left", cents: r.left, hint: "Money in minus money out" },
  ];
  const busy = r.buckets.filter((b) => b.in || b.out);

  return (
    <div className="space-y-4">
      <PageHeader title="Cash flow & profit" subtitle="From your bank transactions and the payments recorded in this app." />
      <ReportTabs current="cash-flow" period={p} finance />

      {!r.connected ? (
        <EmptyState action={<Link href="/settings/bank" className={btn.primary}>Connect a bank</Link>}>Connect your bank to see what comes in, what goes out and what&apos;s left.</EmptyState>
      ) : (
        <>
          <PeriodNav path="/reports/cash-flow" period={p} today={today} />

          {r.firstDay && p.from < r.firstDay && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Your bank transactions start {longDay(r.firstDay)}, so earlier spending isn&apos;t counted here.</p>
          )}
          {r.unsorted.count > 0 && (
            <p className="rounded-xl bg-brand-soft px-4 py-3 text-sm text-brand-dark">
              {r.unsorted.count} transaction{r.unsorted.count === 1 ? " isn't" : "s aren't"} sorted yet, so the profit below is a rough guess.{" "}
              <Link href={`/reports/transactions?${dates}`} className="font-semibold underline">Sort them</Link>
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {tiles.map((t) => (
              <Card key={t.title}>
                <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">{t.title}</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">{formatMoney(t.cents)}</p>
                <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.hint}</p>
              </Card>
            ))}
          </div>

          <Card title="Estimated profit">
            <Lines
              rows={[
                { label: "Money received from customers (without sales tax)", cents: r.profit.revenue },
                ...(r.profit.otherIncome ? [{ label: "Other income", cents: r.profit.otherIncome }] : []),
                { label: "Expenses", cents: -r.profit.expenses },
              ]}
              total={["Estimated profit", r.profit.estimate]}
            />
            <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
              Customer money comes from payments recorded in this app: {formatMoney(r.profit.revenue + r.profit.salesTax)} with sales tax. Your bank shows {formatMoney(r.customerDeposits)} in customer
              payments. A big difference usually means payments that weren&apos;t recorded here, or card fees taken out before the money reached your bank.
            </p>
          </Card>

          {r.count === 0 ? (
            <EmptyState>No bank transactions in these dates.</EmptyState>
          ) : (
            <>
              <Card title={`What was left, ${UNIT_TITLES[r.unit].toLowerCase()}`}>
                <RevenueChart bars={r.buckets.map((b) => ({ key: b.key, label: b.label, short: b.short, cents: b.in - b.out }))} />
              </Card>
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <Card title="Where it went">
                  <Lines rows={r.moneyOut.map((g) => ({ label: g.name, cents: g.cents, href: `/reports/transactions?show=${g.key}&${dates}` }))} total={["Money out", r.total.out]} />
                </Card>
                <Card title="Where it came from">
                  <Lines rows={r.moneyIn.map((g) => ({ label: g.name, cents: g.cents, href: `/reports/transactions?show=${g.key}&${dates}` }))} total={["Money in", r.total.in]} />
                </Card>
              </div>
              <Card title={UNIT_TITLES[r.unit]}>
                <table className="w-full text-sm">
                  <thead className="text-xs text-zinc-600 dark:text-zinc-400">
                    <tr>
                      <th className="py-2 text-left">Date</th>
                      <th className={cell}>In</th>
                      <th className={cell}>Out</th>
                      <th className={cell}>Left</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {busy.map((b) => (
                      <tr key={b.key}>
                        <th scope="row" className="py-2 text-left font-normal">{b.label}</th>
                        <td className={cell}>{formatMoney(b.in)}</td>
                        <td className={cell}>{formatMoney(b.out)}</td>
                        <td className={cell}>{formatMoney(b.in - b.out)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          )}

          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Moves between your own accounts and card payments are left out, so nothing counts twice. Loans, owner money, sales tax payments, and trucks and boxes you buy change your cash but not the profit
            estimate. Use your accountant&apos;s numbers for taxes.
          </p>
        </>
      )}
    </div>
  );
}
