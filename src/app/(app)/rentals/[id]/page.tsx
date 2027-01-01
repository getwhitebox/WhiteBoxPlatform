// One rental: box + job site, price, where it is, and the next step.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatAddress, formatDate, formatDateTime } from "@/lib/format";
import { CLEANLINESS_LABELS, CONTAINER_STATUS_LABELS, DOOR_FACING_LABELS, EVENT_LABELS, JOB_STATUS_LABELS, JOB_TYPE_LABELS, arrivalWindow, daysSince, formatRate, rentalStage, type Cleanliness } from "@/lib/labels";
import { getRental, getYards, todayIn } from "@/server/rentals";
import { getComingDays, getScheduleSettings, jobTypesFor, listRentalJobs } from "@/server/jobs";
import { cancelJobAction, scheduleJobAction } from "../../schedule/actions";
import { ScheduleJobForm, SimpleActionButton } from "../../schedule/job-forms";
import { canEditCustomers } from "@/server/permissions";
import { Badge, Card, Details, EmptyState, PageHeader } from "@/components/ui";
import { ConfirmButton } from "@/components/inline-forms";
import { cancelReservationAction, moveAction, updateTermsAction } from "../actions";
import { MoveForm, TermsForm } from "../rental-forms";
import { canBill, getFinalRent, listInvoicesFor } from "@/server/invoices";
import { formatMoney } from "@/lib/format";
import { firstInvoiceAction, rentalBillingAction } from "../../invoices/actions";
import { ActionButton, RentalBillingForm } from "../../invoices/invoice-forms";
import { InvoiceBadge } from "../../invoices/invoice-badge";

const STAGE_TONE = { RESERVED: "amber", ACTIVE: "blue", ENDED: "gray", CANCELLED: "gray" } as const;
const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const money = (cents: number | null) => (cents === null ? "" : `$${(cents / 100).toFixed(2)}`);

export const metadata = { title: "Rental" };

export default async function RentalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const result = await getRental(session, id);
  if (!result) notFound();
  const { rental: r, events } = result;
  const [yards, coming] = await Promise.all([getYards(session), getComingDays(session)]);
  const [jobs, schedule] = await Promise.all([listRentalJobs(session, id), getScheduleSettings(session)]);
  const openJob = jobs.find((j) => j.status === "SCHEDULED" || j.status === "EN_ROUTE");
  const tripTypes = jobTypesFor(r);
  const canEdit = canEditCustomers(session);
  const billing = canBill(session);
  const invoices = billing ? await listInvoicesFor(session, { rentalId: id }) : [];
  const finalRent = billing ? await getFinalRent(session, id) : null;
  const today = todayIn(session.company.timeZone);
  const site = r.project;
  const siteAddress = formatAddress({ line1: site.siteAddressLine1, line2: site.siteAddressLine2, city: site.siteCity, state: site.siteState, postalCode: site.sitePostalCode });
  const newAddress = formatAddress({ line1: site.newAddressLine1, line2: site.newAddressLine2, city: site.newCity, state: site.newState, postalCode: site.newPostalCode });
  const stored = daysSince(r.storedSince);
  const out = daysSince(r.startDate);

  const whereNow =
    r.status !== "ACTIVE"
      ? null
      : r.location === "STORAGE"
        ? `${r.storageLocation?.name ?? "Storage yard"} – stored ${stored} day${stored === 1 ? "" : "s"}`
        : r.location === "NEW_ADDRESS"
          ? newAddress || "New address"
          : siteAddress || "Job site";

  return (
    <div className="space-y-4">
      <PageHeader
        back={{ href: `/sites/${site.id}`, label: site.name }}
        title={`${r.container.unitNumber} · ${site.customer.displayName}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={STAGE_TONE[r.status]}>{rentalStage(r)}</Badge>
            <span>{formatRate(r.rateCents, r.ratePeriod)}</span>
            {stored !== null && r.status === "ACTIVE" && r.location === "STORAGE" && stored > 183 && <Badge tone="red">In storage over 6 months</Badge>}
          </span>
        }
      />

      <Card title="Details">
        <Details
          items={[
            ["Box", <Link key="b" href={`/containers/${r.container.id}`} className="underline">{r.container.unitNumber} ({CONTAINER_STATUS_LABELS[r.container.status]})</Link>],
            ["Customer", <Link key="c" href={`/customers/${site.customer.id}`} className="underline">{site.customer.displayName}</Link>],
            ["Job site", <Link key="s" href={`/sites/${site.id}`} className="underline">{site.name}</Link>],
            ["Where it is now", whereNow],
            ["Planned delivery", r.status === "RESERVED" ? formatDate(r.plannedStartDate) : ""],
            ["Delivered", r.startDate ? `${formatDate(r.startDate)}${out !== null && r.status === "ACTIVE" ? ` (${out} days ago)` : ""}` : ""],
            ["Ended", formatDate(r.endDate)],
            ["Price", formatRate(r.rateCents, r.ratePeriod)],
            ["Delivery / pickup fees", [money(r.deliveryFeeCents), money(r.pickupFeeCents)].filter(Boolean).join(" / ")],
            ["Expected end", formatDate(r.plannedEndDate)],
            ["Doors facing", r.doorFacing ? <strong key="d">{DOOR_FACING_LABELS[r.doorFacing]}</strong> : "Not set"],
            ["Placement", r.placementNotes],
            ["Notes", r.notes],
          ]}
        />
        {canEdit && (
          <div className="mt-3">
            <TermsForm
              action={updateTermsAction.bind(null, id)}
              initial={{
                rate: dollars(r.rateCents),
                ratePeriod: r.ratePeriod,
                deliveryFee: dollars(r.deliveryFeeCents),
                pickupFee: dollars(r.pickupFeeCents),
                plannedEndDate: r.plannedEndDate ? r.plannedEndDate.toISOString().slice(0, 10) : "",
                placementNotes: r.placementNotes ?? "",
                doorFacing: r.doorFacing ?? "",
                notes: r.notes ?? "",
              }}
            />
          </div>
        )}
      </Card>

      <Card title="Trips">
        {jobs.length > 0 && (
          <ul className="mb-3 space-y-2">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={j.status === "COMPLETED" ? "gray" : j.status === "CANCELLED" ? "gray" : "blue"}>{JOB_TYPE_LABELS[j.type]}</Badge>
                <Link href={`/schedule?date=${j.scheduledDate.toISOString().slice(0, 10)}`} className="underline">
                  {formatDate(j.scheduledDate)}
                </Link>
                <span>{arrivalWindow(j.plannedTime, j.windowMinutes)}</span>
                <span className="text-zinc-600 dark:text-zinc-400">· {JOB_STATUS_LABELS[j.status]}</span>
                {canEdit && (j.status === "SCHEDULED" || j.status === "EN_ROUTE") && (
                  <SimpleActionButton action={cancelJobAction.bind(null, j.id)} label="Cancel" className="text-sm underline" confirm="Cancel this trip?" />
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && tripTypes.length > 0 && !openJob && (
          <ScheduleJobForm
            action={scheduleJobAction.bind(null, id)}
            types={tripTypes}
            today={coming.nextWorkDay}
            yards={yards}
            hasNewAddress={Boolean(site.newAddressLine1)}
            windowMinutes={schedule.windowMinutes}
            jobMinutes={schedule.jobMinutes}
          />
        )}
        {openJob && <p className="text-sm text-zinc-600 dark:text-zinc-400">A trip is already scheduled. It updates this box automatically when the driver marks it done.</p>}
        {jobs.length === 0 && tripTypes.length === 0 && <p className="text-sm text-zinc-600 dark:text-zinc-400">No trips.</p>}
      </Card>

      {billing && (
        <Card title="Billing">
          {invoices.length > 0 ? (
            <ul className="mb-4 space-y-2">
              {invoices.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <Link href={`/invoices/${inv.id}`} className="font-medium underline">
                    {inv.number}
                  </Link>
                  <InvoiceBadge inv={inv} today={today} />
                  <span className="text-zinc-600 dark:text-zinc-400">
                    {formatMoney(inv.totalCents)} · {inv.status === "OPEN" ? `due ${formatDate(inv.dueDate)}` : formatDate(inv.issueDate)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              No invoices yet.{r.autoBill ? " The first one is created when the delivery is scheduled." : ""}
            </p>
          )}
          {finalRent && (finalRent.thirds !== null || finalRent.creditedCents > 0 || finalRent.refundDueCents > 0) && (
            <div className="mb-4 rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-700">
              <p>
                Last period ({r.status === "ENDED" ? "picked up" : "pickup"} {formatDate(new Date(`${finalRent.pickupIso}T00:00:00Z`))}):{" "}
                <span className="font-medium">
                  {finalRent.thirds === 1 ? "1/3 charged" : finalRent.thirds === 2 ? "2/3 charged" : finalRent.thirds === 0 ? "not charged" : "full period"}
                </span>
              </p>
              {finalRent.creditedCents > 0 && <p className="text-zinc-600 dark:text-zinc-400">{formatMoney(finalRent.creditedCents)} credited on the pickup invoice for storage already paid.</p>}
              {finalRent.refundDueCents > 0 && (
                <p className="font-medium text-amber-700 dark:text-amber-400">
                  Refund due: {formatMoney(finalRent.refundDueCents)} (already paid, more than the pickup charge). Refund it, or apply it to another invoice.
                </p>
              )}
            </div>
          )}
          {r.autoBill && (r.status === "RESERVED" || r.status === "ACTIVE") && !invoices.some((i) => i.status !== "VOID") && (
            <div className="mb-4">
              <ActionButton action={firstInvoiceAction.bind(null, id)} label="Create first invoice now" busyLabel="Creating…" />
            </div>
          )}
          {(r.status === "RESERVED" || r.status === "ACTIVE") && (
            <RentalBillingForm
              action={rentalBillingAction.bind(null, id)}
              initial={{
                autoBill: r.autoBill,
                nextBillDate: r.nextBillDate ? r.nextBillDate.toISOString().slice(0, 10) : "",
                redeliveryFee: dollars(r.redeliveryFeeCents),
              }}
            />
          )}
        </Card>
      )}

      {canEdit && (r.status === "RESERVED" || r.status === "ACTIVE") && (
        <Card title="Record a move without scheduling">
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            For moves that already happened, or weren&apos;t scheduled. Normally, schedule a trip above and the driver marks it done.
          </p>
          <div className="space-y-2">
            {r.status === "RESERVED" && (
              <>
                <MoveForm action={moveAction.bind(null, id, "deliver")} title="✓ Delivered to the job site" today={today} withCleanliness submitLabel="Mark delivered" />
                <div className="pt-1">
                  <ConfirmButton action={cancelReservationAction.bind(null, id)} label="Cancel reservation" confirm="Cancel this reservation? The box becomes available again." />
                </div>
              </>
            )}
            {r.status === "ACTIVE" && r.location !== "STORAGE" && (
              <>
                <MoveForm
                  action={moveAction.bind(null, id, "storage")}
                  title="→ Moved to our storage yard (full)"
                  description="The box stays rented. It shows as “In storage” until it's delivered to the new address."
                  today={today}
                  yards={yards}
                  needsYard
                  submitLabel="Move to storage"
                />
                <MoveForm
                  action={moveAction.bind(null, id, "pickup")}
                  title="✓ Picked up (rental ends)"
                  description="The box returns to the yard and becomes available."
                  today={today}
                  yards={yards}
                  needsYard
                  withCleanliness
                  submitLabel="Mark picked up"
                />
              </>
            )}
            {r.status === "ACTIVE" && r.location === "STORAGE" && (
              <>
                <MoveForm
                  action={moveAction.bind(null, id, "from-storage")}
                  title="→ Delivered from storage"
                  description={newAddress ? `New address: ${newAddress}` : "Tip: add the new address on the job site first."}
                  today={today}
                  toChoice
                  submitLabel="Mark delivered"
                />
                <MoveForm
                  action={moveAction.bind(null, id, "pickup")}
                  title="✓ Emptied at the yard (rental ends)"
                  description="For when the customer collects their things from our yard instead."
                  today={today}
                  yards={yards}
                  needsYard
                  withCleanliness
                  submitLabel="End rental"
                />
              </>
            )}
          </div>
        </Card>
      )}

      <Card title="History of this rental">
        {events.length === 0 ? (
          <EmptyState>No history yet.</EmptyState>
        ) : (
          <ol className="space-y-3">
            {events.map((e) => {
              const d = (e.details ?? {}) as { cleanliness?: Cleanliness; to?: string };
              return (
                <li key={e.id} className="text-sm">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{EVENT_LABELS[e.type]}</span>
                  {e.toStatus && <span className="text-zinc-600 dark:text-zinc-400"> → {CONTAINER_STATUS_LABELS[e.toStatus]}</span>}
                  {d.to === "NEW_ADDRESS" && <span className="text-zinc-600 dark:text-zinc-400"> (new address)</span>}
                  {d.cleanliness && <span className="text-zinc-600 dark:text-zinc-400"> · {CLEANLINESS_LABELS[d.cleanliness]}</span>}
                  {e.toLocation && <span className="text-zinc-600 dark:text-zinc-400"> · {e.toLocation.name}</span>}
                  {e.notes && <p className="text-zinc-700 dark:text-zinc-300">{e.notes}</p>}
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    {formatDateTime(e.occurredAt, session.company.timeZone)} · {e.recordedBy?.fullName ?? e.recordedBy?.email ?? "System"}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}
