// All invoices: what's owed, what's overdue, what's been paid.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDate, formatDayIn, formatMoney } from "@/lib/format";
import { canBill, invoiceCounts, listInvoices, type InvoiceFilter } from "@/server/invoices";
import { todayIn } from "@/server/rentals";
import { fieldClass } from "@/components/form-fields";
import { btn, EmptyState, PageHeader } from "@/components/ui";
import { runBillingAction } from "./actions";
import { ActionButton } from "./invoice-forms";
import { InvoiceBadge } from "./invoice-badge";

const TABS: { value: InvoiceFilter; label: string; count?: "open" | "overdue" | "pending" }[] = [
  { value: "open", label: "Open", count: "open" },
  { value: "overdue", label: "Overdue", count: "overdue" },
  { value: "pending", label: "Bank payments clearing", count: "pending" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
  { value: "all", label: "All" },
];

export const metadata = { title: "Invoices" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ show?: string; q?: string }> }) {
  const { show = "open", q = "" } = await searchParams;
  const session = await requireSession();
  if (!canBill(session)) redirect("/");
  const filter = (TABS.some((t) => t.value === show) ? show : "open") as InvoiceFilter;
  const invoices = await listInvoices(session, filter, q);
  const counts = (await invoiceCounts(session))!;
  const today = todayIn(session.company.timeZone);

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle={
          <>
            {formatMoney(counts.openBalance)} owed on {counts.open} open invoice{counts.open === 1 ? "" : "s"}
            {counts.overdue > 0 && (
              <>
                {" · "}
                <Link href="/invoices?show=overdue" className="font-medium text-red-700 underline dark:text-red-300">
                  {formatMoney(counts.overdueBalance)} overdue
                </Link>
              </>
            )}
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/invoices/sales-tax" className={btn.secondary}>
              Sales tax report
            </Link>
            <ActionButton action={runBillingAction} label="Create this month's invoices now" busyLabel="Billing…" />
          </div>
        }
      />
      <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
        Invoices are created automatically: the first one when a delivery is scheduled, then each month a week before the delivery-date anniversary.
        For a one-off charge (cleaning, damage), open the customer and choose “New invoice”.
      </p>

      <nav aria-label="Invoice views" className="mb-3 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.value} href={`/invoices?show=${t.value}`} aria-current={filter === t.value ? "page" : undefined} className={filter === t.value ? btn.primary : btn.secondary}>
            {t.label}
            {t.count && <span className="tabular-nums opacity-75">{counts[t.count]}</span>}
          </Link>
        ))}
      </nav>

      <form className="mb-4 flex gap-2" role="search">
        <input type="hidden" name="show" value={filter} />
        <label htmlFor="q" className="sr-only">
          Search invoices
        </label>
        <input id="q" name="q" defaultValue={q} placeholder="Invoice number or customer…" className={`${fieldClass} max-w-sm`} />
        <button type="submit" className={btn.secondary}>
          Search
        </button>
      </form>

      {invoices.length === 0 ? (
        <EmptyState action={<Link href="/invoices?show=all" className={btn.secondary}>Show all invoices</Link>}>No invoices match this view.</EmptyState>
      ) : (
        <ul className="divide-y divide-zinc-200 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
          {invoices.map((inv) => (
            <li key={inv.id}>
              <Link href={`/invoices/${inv.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                <span className="w-24 font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{inv.number}</span>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{inv.customer.displayName}</p>
                  <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">{inv.project?.name ?? "—"}</p>
                </div>
                <InvoiceBadge inv={inv} today={today} />
                <span className="w-32 text-sm text-zinc-600 dark:text-zinc-400">
                  {inv.status === "PAID" ? `Paid ${formatDayIn(inv.paidAt, session.company.timeZone)}` : inv.status === "VOID" ? `Voided ${formatDayIn(inv.voidedAt, session.company.timeZone)}` : `Due ${formatDate(inv.dueDate)}`}
                </span>
                <span className="w-24 text-right text-sm tabular-nums text-zinc-700 dark:text-zinc-300">
                  {formatMoney(inv.status === "OPEN" ? inv.totalCents - inv.paidCents : inv.totalCents)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
