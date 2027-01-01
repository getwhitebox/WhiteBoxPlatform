// All rentals, grouped by where the boxes are.
import Link from "next/link";
import { requireSession } from "@/lib/session";
import { formatDate } from "@/lib/format";
import { daysSince, formatRate, rentalStage } from "@/lib/labels";
import { getRentalCounts, listRentals, type RentalFilter } from "@/server/rentals";
import { fieldClass } from "@/components/form-fields";
import { Badge, btn, EmptyState, PageHeader } from "@/components/ui";

const TABS: { value: RentalFilter; label: string; count?: keyof Awaited<ReturnType<typeof getRentalCounts>> }[] = [
  { value: "open", label: "All open" },
  { value: "reserved", label: "Reserved", count: "reserved" },
  { value: "site", label: "At job sites", count: "atSite" },
  { value: "storage", label: "In storage", count: "inStorage" },
  { value: "new-address", label: "At new address", count: "atNewAddress" },
  { value: "ended", label: "Ended" },
];
const TONE = { RESERVED: "amber", ACTIVE: "blue", ENDED: "gray", CANCELLED: "gray" } as const;

export const metadata = { title: "Rentals" };

export default async function RentalsPage({ searchParams }: { searchParams: Promise<{ show?: string; q?: string }> }) {
  const { show = "open", q = "" } = await searchParams;
  const session = await requireSession();
  const filter = (TABS.some((t) => t.value === show) ? show : "open") as RentalFilter;
  const [rentals, counts] = await Promise.all([listRentals(session, filter, q), getRentalCounts(session)]);

  return (
    <div>
      <PageHeader
        title="Rentals"
        subtitle={
          <>
            {counts.atSite + counts.inStorage + counts.atNewAddress} boxes out · {counts.reserved} reserved
            {counts.longStorage > 0 && (
              <>
                {" · "}
                <Link href="/rentals?show=storage" className="font-medium text-red-700 underline dark:text-red-300">
                  {counts.longStorage} in storage over 6 months
                </Link>
              </>
            )}
          </>
        }
      />
      <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">To rent a box, open the customer&apos;s job site and choose “Add boxes”.</p>

      <nav aria-label="Rental views" className="mb-3 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.value}
            href={`/rentals?show=${t.value}`}
            aria-current={filter === t.value ? "page" : undefined}
            className={filter === t.value ? btn.primary : btn.secondary}
          >
            {t.label}
            {t.count && <span className="tabular-nums opacity-75">{counts[t.count]}</span>}
          </Link>
        ))}
      </nav>

      <form className="mb-4 flex gap-2" role="search">
        <input type="hidden" name="show" value={filter} />
        <label htmlFor="q" className="sr-only">
          Search rentals
        </label>
        <input id="q" name="q" defaultValue={q} placeholder="Box, customer or job site…" className={`${fieldClass} max-w-sm`} />
        <button type="submit" className={btn.secondary}>
          Search
        </button>
      </form>

      {rentals.length === 0 ? (
        <EmptyState action={<Link href="/sites" className={btn.secondary}>Go to job sites</Link>}>No rentals here. A rental starts when you add a box to a job site.</EmptyState>
      ) : (
        <ul className="divide-y divide-zinc-200 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
          {rentals.map((r) => {
            const stored = daysSince(r.storedSince);
            const out = daysSince(r.startDate);
            const long = r.status === "ACTIVE" && r.location === "STORAGE" && (stored ?? 0) > 183;
            return (
              <li key={r.id}>
                <Link href={`/rentals/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                  <span className="w-16 font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{r.container.unitNumber}</span>
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{r.project.customer.displayName}</p>
                    <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">{r.project.name}</p>
                  </div>
                  <Badge tone={long ? "red" : TONE[r.status]}>{rentalStage(r)}</Badge>
                  <span className="w-40 text-sm text-zinc-600 dark:text-zinc-400">
                    {r.status === "RESERVED"
                      ? `Planned ${formatDate(r.plannedStartDate) || "—"}`
                      : r.status === "ACTIVE" && r.location === "STORAGE"
                        ? `Stored ${stored} days`
                        : r.status === "ACTIVE"
                          ? `Out ${out} days`
                          : `Ended ${formatDate(r.endDate)}`}
                  </span>
                  <span className="w-24 text-right text-sm tabular-nums text-zinc-700 dark:text-zinc-300">{formatRate(r.rateCents, r.ratePeriod)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
