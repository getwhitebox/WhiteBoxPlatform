// Bank transactions: sort each one into a category (owners and admins only).
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDate, formatMoney } from "@/lib/format";
import { longDay, parseDay } from "@/lib/revenue";
import { listTransactions } from "@/server/banking";
import { canManageSettings } from "@/server/permissions";
import { fieldClass } from "@/components/form-fields";
import { Badge, btn, Card, EmptyState, PageHeader } from "@/components/ui";
import { ReportTabs } from "../period-nav";
import { sortTransactionAction } from "./actions";
import { CategoryPicker } from "./category-picker";

export const metadata = { title: "Bank transactions" };

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<{ show?: string; q?: string; from?: string; to?: string }> }) {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/reports");
  const { show = "unsorted", q = "", from: f, to: t } = await searchParams;
  const [from, to] = [parseDay(f) ?? undefined, parseDay(t) ?? undefined];
  const { items, total, unsorted, categories, connected } = await listTransactions(session, { show, q, from, to });
  const options = categories.map(({ id, name }) => ({ id, name }));

  return (
    <div className="space-y-4">
      <PageHeader title="Bank transactions" subtitle="Choose what each one was for. The app remembers it for the next time that business shows up." />
      <ReportTabs current="transactions" finance />
      {!connected ? (
        <EmptyState action={<Link href="/settings/bank" className={btn.primary}>Connect a bank</Link>}>Connect your bank and its transactions show up here.</EmptyState>
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-2" role="search">
            {from && to && (
              <>
                <input type="hidden" name="from" value={from} />
                <input type="hidden" name="to" value={to} />
              </>
            )}
            <label className="text-sm">
              <span className="mb-1 block text-zinc-600 dark:text-zinc-400">Show</span>
              <select key={show} name="show" defaultValue={show} className={`${fieldClass} w-auto!`}>
                <option value="unsorted">Not sorted yet ({unsorted})</option>
                <option value="all">All</option>
                {categories.map((c) => (
                  <option key={c.key} value={c.key}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-zinc-600 dark:text-zinc-400">Business name</span>
              <input key={q} name="q" defaultValue={q} className={`${fieldClass} w-auto!`} />
            </label>
            <button type="submit" className={btn.primary}>Show</button>
          </form>
          {from && to && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Only {longDay(from)} – {longDay(to)}. <Link href={`/reports/transactions?show=${show}`} className="underline">Show all dates</Link>
            </p>
          )}

          {items.length === 0 ? (
            <EmptyState action={show === "unsorted" && <Link href="/reports/cash-flow" className={btn.primary}>See cash flow & profit</Link>}>
              {show === "unsorted" && !q ? "Everything is sorted. Nice work!" : "No transactions match."}
            </EmptyState>
          ) : (
            <Card>
              <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {items.map((x) => (
                  <li key={x.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[1fr_auto_16rem]">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{x.description}</p>
                      <p className="text-sm text-zinc-600 dark:text-zinc-400">
                        {formatDate(x.date)} · {x.account.name} {x.account.mask} {x.pending && <Badge>Pending</Badge>}
                      </p>
                    </div>
                    <p className="text-right font-semibold tabular-nums">
                      {x.amountCents > 0 ? "+" : ""}
                      {formatMoney(x.amountCents)}
                    </p>
                    <CategoryPicker action={sortTransactionAction.bind(null, x.id)} value={x.categoryId ?? ""} options={options} label={x.description} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {total > items.length && <p className="text-sm text-zinc-600 dark:text-zinc-400">Showing the newest {items.length} of {total}.</p>}
        </>
      )}
    </div>
  );
}
