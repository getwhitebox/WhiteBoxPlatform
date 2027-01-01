// Settings → Sales tax (admins only): tax areas and their rates by quarter.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDate } from "@/lib/format";
import { listTaxAreas } from "@/server/tax-settings";
import { canManageSettings } from "@/server/permissions";
import { todayIn } from "@/server/rentals";
import { Badge, Card, PageHeader } from "@/components/ui";
import { addTaxRateAction, saveTaxAreaAction } from "./actions";
import { TaxAreaForm, TaxRateForm } from "./tax-forms";

const pct = (milli: number) => `${(milli / 1000).toFixed(milli % 10 ? 3 : 2)}%`;

export const metadata = { title: "Sales tax settings" };

export default async function SalesTaxPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const areas = await listTaxAreas(session);
  const today = todayIn(session.company.timeZone);
  const isoOf = (d: Date) => d.toISOString().slice(0, 10);
  const unverified = areas.some((a) => a.rates[0]?.source?.includes("verify"));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales tax"
        subtitle="Each charge is taxed at the combined rate of the area where the box is. Rates change by quarter: add the new rate with its start date and older invoices keep the rate they had."
      />
      <Card>
        <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-700 dark:text-zinc-300">
          <li>
            Whether tax is charged at all, and whether your prices include it, is set in{" "}
            <Link href="/settings/billing" className="underline">
              Billing
            </Link>
            .
          </li>
          <li>Job sites are put in an area by their city. For addresses outside city limits (unincorporated county), choose the area on the job site.</li>
          <li>
            Check new rates each quarter (January, April, July, October) at{" "}
            <a href="https://tax.utah.gov/sales/rates" target="_blank" rel="noreferrer" className="underline">
              tax.utah.gov/sales/rates
            </a>
            .
          </li>
        </ul>
        {unverified && (
          <p className="mt-3 text-sm font-medium text-amber-700 dark:text-amber-400">
            The starting rates came from Utah&apos;s table labelled 2026-04. Please check them against the current quarter and save any changes.
          </p>
        )}
      </Card>

      <Card title={`Tax areas (${areas.length})`}>
        {areas.length === 0 && <p className="text-sm text-zinc-600 dark:text-zinc-400">No tax areas yet. Add one below.</p>}
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {areas.map((a) => {
            const current = a.rates.find((r) => isoOf(r.effectiveFrom) <= today) ?? a.rates.at(-1);
            const upcoming = a.rates.filter((r) => isoOf(r.effectiveFrom) > today);
            return (
              <li key={a.id} className="py-2">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="w-56 font-medium text-zinc-900 dark:text-zinc-100">{a.name}</span>
                    <span className="w-16 tabular-nums text-zinc-600 dark:text-zinc-400">{a.code}</span>
                    <span className="w-20 font-semibold tabular-nums">{current ? pct(current.rateMilli) : "—"}</span>
                    {upcoming.map((u) => (
                      <Badge key={u.id} tone="amber">
                        {pct(u.rateMilli)} from {formatDate(u.effectiveFrom)}
                      </Badge>
                    ))}
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">{a.cities.length ? a.cities.join(", ") : "chosen by hand"}</span>
                  </summary>
                  <div className="mt-3 space-y-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                    <div>
                      <p className="mb-2 text-sm font-medium">Rates</p>
                      <ul className="mb-3 space-y-1 text-sm text-zinc-600 dark:text-zinc-400">
                        {a.rates.map((r) => (
                          <li key={r.id}>
                            <span className="tabular-nums">{pct(r.rateMilli)}</span> from {formatDate(r.effectiveFrom)}
                            {r.source ? <span className="text-xs"> · {r.source}</span> : null}
                          </li>
                        ))}
                      </ul>
                      <TaxRateForm action={addTaxRateAction.bind(null, a.id)} today={today} />
                    </div>
                    <div>
                      <p className="mb-2 text-sm font-medium">Area details</p>
                      <TaxAreaForm
                        action={saveTaxAreaAction.bind(null, a.id)}
                        submitLabel="Save area"
                        initial={{ name: a.name, code: a.code, cities: a.cities.join(", ") }}
                      />
                    </div>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Add a tax area">
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Then open it in the list above to add its rate.</p>
        <TaxAreaForm action={saveTaxAreaAction.bind(null, null)} submitLabel="Add tax area" initial={{}} />
      </Card>
    </div>
  );
}
