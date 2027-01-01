// Home: what needs doing now comes first; totals come after.
import { withUser } from "@/lib/db";
import { requireSession } from "@/lib/session";
import type { ContainerStatus } from "@/generated/prisma/client";
import { CONTAINER_STATUS_LABELS } from "@/lib/labels";
import Link from "next/link";
import { getAttentionCounts } from "@/server/containers";
import { getRentalCounts, todayIn } from "@/server/rentals";
import { countUpcoming, listDay } from "@/server/jobs";
import { countUnsigned } from "@/server/contracts";
import { invoiceCounts } from "@/server/invoices";
import { countUnreadTexts } from "@/server/texts";
import { canEditCustomers } from "@/server/permissions";
import { formatMoney } from "@/lib/format";
import { arrivalWindow, JOB_STATUS_LABELS, JOB_TYPE_LABELS } from "@/lib/labels";
import { Avatar } from "@/components/avatar";
import { fieldClass } from "@/components/form-fields";
import { Icon } from "@/components/icon";
import { Badge, btn, Card, EmptyState, PageHeader } from "@/components/ui";

const STATUS_LABELS = CONTAINER_STATUS_LABELS;

export const metadata = { title: "Home" };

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
  const canEdit = canEditCustomers(session);
  const today = todayIn(session.company.timeZone);
  const [attention, rentals, trips, jobs] = await Promise.all([
    getAttentionCounts(session),
    getRentalCounts(session),
    countUpcoming(session),
    listDay(session, today),
  ]);
  const [money, unsigned, unread] = await Promise.all([invoiceCounts(session), countUnsigned(session), countUnreadTexts(session)]);
  const left = jobs.filter((j) => j.status !== "COMPLETED");

  const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
  const todo = [
    { n: trips.overdue, text: many(trips.overdue, "past trip isn't marked done", "past trips aren't marked done"), href: trips.oldestOverdue ? `/schedule?date=${trips.oldestOverdue}` : "/schedule", urgent: true },
    { n: money?.overdue ?? 0, text: `${many(money?.overdue ?? 0, "invoice is", "invoices are")} overdue: ${formatMoney(money?.overdueBalance)}`, href: "/invoices?show=overdue", urgent: true },
    { n: unread, text: many(unread, "new text", "new texts"), href: "/texts", urgent: true },
    { n: rentals.longStorage, text: many(rentals.longStorage, "box has been in storage over 6 months", "boxes have been in storage over 6 months"), href: "/rentals?show=storage", urgent: false },
    { n: attention.boxesWithIssues, text: many(attention.boxesWithIssues, "box has open issues", "boxes have open issues"), href: "/containers?attention=1", urgent: false },
    { n: attention.inMaintenance, text: many(attention.inMaintenance, "box is in maintenance", "boxes are in maintenance"), href: "/containers?status=MAINTENANCE", urgent: false },
    { n: unsigned, text: many(unsigned, "contract is waiting for a signature", "contracts are waiting for a signature"), href: "/contracts", urgent: false },
  ].filter((t) => t.n > 0);

  const counts = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])) as Partial<
    Record<ContainerStatus, number>
  >;
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: session.company.timeZone }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = session.fullName?.trim().split(/\s+/)[0];
  const total = byStatus.reduce((sum, s) => sum + s._count._all, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={firstName ? `${greeting}, ${firstName}` : greeting}
        subtitle={new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: session.company.timeZone }).format(new Date())}
      />

      <form action="/customers" role="search" className="relative">
        <label htmlFor="home-search" className="sr-only">
          Find a customer
        </label>
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-zinc-600">
          <Icon name="search" />
        </span>
        <input id="home-search" name="q" type="search" enterKeyHint="search" placeholder="Name, phone or address" className={`${fieldClass} rounded-full! pl-12!`} />
      </form>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title={`Today's trips${jobs.length ? ` · ${left.length} left` : ""}`} actions={<Link href="/schedule" className={btn.link}>Open schedule</Link>}>
          {left.length === 0 ? (
            <EmptyState action={canEdit && <Link href="/rentals" className={btn.secondary}>Schedule a trip from a rental</Link>}>
              {jobs.length ? "Nice work! All of today's trips are done." : "No trips today."}
            </EmptyState>
          ) : (
            <ol className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {left.slice(0, 5).map((j) => (
                <li key={j.id}>
                  <Link href={`/schedule#trip-${j.id}`} className="flex min-h-16 items-center gap-3 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                    <Avatar name={j.project?.customer.displayName ?? "?"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-zinc-900 dark:text-zinc-100">{j.project?.customer.displayName}</span>
                      <span className="block text-sm text-zinc-600 dark:text-zinc-400">
                        {arrivalWindow(j.plannedTime, j.windowMinutes)} · {j.container?.unitNumber}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1 sm:flex-row">
                    <Badge tone="blue">{JOB_TYPE_LABELS[j.type]}</Badge>
                    {j.status === "EN_ROUTE" && <Badge tone="amber">{JOB_STATUS_LABELS[j.status]}</Badge>}
                    </span>
                  </Link>
                </li>
              ))}
              {left.length > 5 && <li className="pt-2 text-sm text-zinc-600 dark:text-zinc-400">and {left.length - 5} more</li>}
            </ol>
          )}
        </Card>

        <Card title="Needs attention">
          {todo.length === 0 ? (
            <EmptyState>You&apos;re all caught up.</EmptyState>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {todo.map((t) => (
                <li key={t.text}>
                  <Link href={t.href} className="flex min-h-12 items-center gap-3 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-50 dark:text-zinc-100 dark:hover:bg-zinc-800/60">
                    <Badge tone={t.urgent ? "red" : "amber"}>{t.urgent ? "Now" : "Soon"}</Badge>
                    <span className="flex-1">{t.text}</span>
                    <span aria-hidden="true">›</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <section aria-labelledby="rentals" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="rentals" className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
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
              <dt className="text-xs text-zinc-600 dark:text-zinc-400">{label}</dt>
              <dd className="text-2xl font-bold tabular-nums text-brand-dark dark:text-zinc-50">{n}</dd>
            </Link>
          ))}
        </dl>
      </section>

      <section aria-labelledby="fleet" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="fleet" className="mb-4 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
          Fleet · {total} containers
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-4">
          {(Object.keys(STATUS_LABELS) as ContainerStatus[]).map((status) => (
            <Link key={status} href={`/containers?status=${status}`} className="rounded-xl bg-zinc-50 p-3 hover:bg-zinc-100 dark:bg-zinc-950 dark:hover:bg-zinc-800">
              <dt className="text-xs text-zinc-600 dark:text-zinc-400">{STATUS_LABELS[status]}</dt>
              <dd className="text-2xl font-bold tabular-nums text-brand-dark dark:text-zinc-50">
                {counts[status] ?? 0}
              </dd>
            </Link>
          ))}
        </dl>
      </section>

      <section aria-labelledby="yards" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <h2 id="yards" className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
          Yards
        </h2>
        <ul className="space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
          {yards.map((y) => (
            <li key={y.id}>
              {y.name}
              {y.city && (
                <span className="text-zinc-600 dark:text-zinc-400">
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
