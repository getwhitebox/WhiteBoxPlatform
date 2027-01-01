// Monthly sales tax report by tax area (for the state return).
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatMoney } from "@/lib/format";
import { canBill } from "@/server/invoices";
import { salesTaxReport } from "@/server/tax-settings";
import { todayIn } from "@/server/rentals";
import { btn, Card, PageHeader } from "@/components/ui";

const pct = (milli: number) => `${(milli / 1000).toFixed(milli % 10 ? 3 : 2)}%`;

function shiftMonth(month: string, k: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return d.toISOString().slice(0, 7);
}

export const metadata = { title: "Sales tax report" };

export default async function SalesTaxReportPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const session = await requireSession();
  if (!canBill(session)) redirect("/");
  const thisMonth = todayIn(session.company.timeZone).slice(0, 7);
  const { month: asked } = await searchParams;
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : shiftMonth(thisMonth, -1);
  const report = await salesTaxReport(session, month, canBill(session));
  const label = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const cell = "py-2 pr-3 text-right tabular-nums";

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Sales tax – ${label}`}
        subtitle="Charges billed this month, by the tax area where the box was. Sales are shown without the tax in them."
        back={{ href: "/invoices", label: "Invoices" }}
      />
      <div className="flex flex-wrap items-end gap-2">
        <Link href={`/invoices/sales-tax?month=${shiftMonth(month, -1)}`} className={btn.secondary}>
          ← Previous month
        </Link>
        {month < thisMonth && (
          <Link href={`/invoices/sales-tax?month=${shiftMonth(month, 1)}`} className={btn.secondary}>
            Next month →
          </Link>
        )}
        <form className="flex items-end gap-2">
          <label className="text-sm">
            <span className="mb-1 block text-zinc-600 dark:text-zinc-400">Month</span>
            <input type="month" name="month" defaultValue={month} className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
          </label>
          <button type="submit" className={btn.secondary}>
            Show
          </button>
        </form>
      </div>

      <Card>
        {report.lineCount === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">No charges were billed in {label}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
                <tr>
                  <th className="py-2 pr-3">Tax area</th>
                  <th className="py-2 pr-3">Code</th>
                  <th className="py-2 pr-3">Rate</th>
                  <th className="py-2 pr-3 text-right">Total sales</th>
                  <th className="py-2 pr-3 text-right">Taxable</th>
                  <th className="py-2 pr-3 text-right">Not taxed</th>
                  <th className="py-2 pr-3 text-right">Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {report.rows.map((r) => (
                  <tr key={r.key}>
                    <td className="py-2 pr-3 font-medium text-zinc-900 dark:text-zinc-100">{r.name}</td>
                    <td className="py-2 pr-3 tabular-nums text-zinc-600 dark:text-zinc-400">{r.code}</td>
                    <td className="py-2 pr-3 tabular-nums text-zinc-600 dark:text-zinc-400">{r.rates.length ? r.rates.map(pct).join(", ") : "—"}</td>
                    <td className={cell}>{formatMoney(r.salesCents)}</td>
                    <td className={cell}>{formatMoney(r.taxableCents)}</td>
                    <td className={cell}>{formatMoney(r.exemptCents)}</td>
                    <td className={`${cell} font-semibold`}>{formatMoney(r.taxCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-zinc-300 font-semibold dark:border-zinc-700">
                <tr>
                  <td className="py-2 pr-3" colSpan={3}>
                    Total
                  </td>
                  <td className={cell}>{formatMoney(report.totals.salesCents)}</td>
                  <td className={cell}>{formatMoney(report.totals.taxableCents)}</td>
                  <td className={cell}>{formatMoney(report.totals.exemptCents)}</td>
                  <td className={cell}>{formatMoney(report.totals.taxCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        Based on invoice date. Charges billed outside the app (Square) aren&apos;t included. Ask your accountant whether to file by invoice date or payment
        date.
      </p>
    </div>
  );
}
