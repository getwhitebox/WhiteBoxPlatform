// Dashboard: a first look at live data, read through the security rules.
import { withUser } from "@/lib/db";
import { requireSession } from "@/lib/session";
import type { ContainerStatus } from "@/generated/prisma/client";
import { CONTAINER_STATUS_LABELS } from "@/lib/labels";
import Link from "next/link";
import { getAttentionCounts } from "@/server/containers";
import { getRentalCounts } from "@/server/rentals";
import { countUpcoming } from "@/server/jobs";

const STATUS_LABELS = CONTAINER_STATUS_LABELS;

export default async function DashboardPage() {
  const session = await requireSession();

  const { byStatus, yards } = await withUser(session.userId, async (db) => {
    const byStatus = await db.container.groupBy({
      by: ["status"],
      where: { companyId: session.company.id, archivedAt: null },
      _count: { _all: true },
    });
    const yards = await db.location.findMany({
      where: { companyId: session.company.id, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, city: true, state: true },
    });
    return { byStatus, yards };
  });
  const attention = await getAttentionCounts(session);
  const rentals = await getRentalCounts(session);
  const trips = await countUpcoming(session);

  const counts = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])) as Partial<
    Record<ContainerStatus, number>
  >;
  const total = byStatus.reduce((sum, s) => sum + s._count._all, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">Dashboard</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{session.company.name}</p>
      </div>

      <section aria-labelledby="fleet" className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="fleet" className="mb-4 font-medium text-zinc-900 dark:text-zinc-100">
          Fleet · {total} containers
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {(Object.keys(STATUS_LABELS) as ContainerStatus[]).map((status) => (
            <Link key={status} href={`/containers?status=${status}`} className="rounded-xl bg-zinc-50 p-3 hover:bg-zinc-100 dark:bg-zinc-950 dark:hover:bg-zinc-800">
              <dt className="text-xs text-zinc-500 dark:text-zinc-400">{STATUS_LABELS[status]}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {counts[status] ?? 0}
              </dd>
            </Link>
          ))}
        </dl>
      </section>

      <section aria-labelledby="today" className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="today" className="mb-2 font-medium text-zinc-900 dark:text-zinc-100">
          Today
        </h2>
        <p className="text-sm">
          <Link href="/schedule" className="underline">
            {trips.today} {trips.today === 1 ? "trip" : "trips"} scheduled today
          </Link>
          {trips.overdue > 0 && (
            <span className="ml-2 font-medium text-red-700 dark:text-red-300">
              · {trips.overdue} past {trips.overdue === 1 ? "trip" : "trips"} not marked done
            </span>
          )}
        </p>
      </section>

      <section aria-labelledby="rentals" className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="rentals" className="mb-3 font-medium text-zinc-900 dark:text-zinc-100">
          Rentals
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Reserved", rentals.reserved, "reserved"],
            ["At job sites", rentals.atSite, "site"],
            ["In storage", rentals.inStorage, "storage"],
            ["At new address", rentals.atNewAddress, "new-address"],
          ].map(([label, n, show]) => (
            <Link key={show} href={`/rentals?show=${show}`} className="rounded-xl bg-zinc-50 p-3 hover:bg-zinc-100 dark:bg-zinc-950 dark:hover:bg-zinc-800">
              <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{n}</dd>
            </Link>
          ))}
        </dl>
        {rentals.longStorage > 0 && (
          <p className="mt-3 text-sm">
            <Link href="/rentals?show=storage" className="font-medium text-red-700 underline dark:text-red-300">
              {rentals.longStorage} {rentals.longStorage === 1 ? "box has" : "boxes have"} been in storage over 6 months
            </Link>
          </p>
        )}
      </section>

      <section aria-labelledby="attention" className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="attention" className="mb-3 font-medium text-zinc-900 dark:text-zinc-100">
          Needs attention
        </h2>
        <ul className="space-y-1 text-sm">
          <li>
            <Link href="/containers?attention=1" className="underline">
              {attention.boxesWithIssues} {attention.boxesWithIssues === 1 ? "box" : "boxes"} with open issues
            </Link>{" "}
            <span className="text-zinc-500 dark:text-zinc-400">({attention.openIssues} issues in total)</span>
          </li>
          <li>
            <Link href="/containers?status=MAINTENANCE" className="underline">
              {attention.inMaintenance} {attention.inMaintenance === 1 ? "box" : "boxes"} in maintenance
            </Link>
          </li>
        </ul>
      </section>

      <section aria-labelledby="yards" className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="yards" className="mb-3 font-medium text-zinc-900 dark:text-zinc-100">
          Yards
        </h2>
        <ul className="space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
          {yards.map((y) => (
            <li key={y.id}>
              {y.name}
              {y.city && (
                <span className="text-zinc-500 dark:text-zinc-400">
                  {" "}
                  · {y.city}, {y.state}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
