// =============================================================================
// Billing engine: creates invoices from rentals and trips, records payments.
// Used by office actions (signed-in connection) and by the daily automatic run
// (system connection), so nothing here reads the session.
//
// Rules (docs/PLAN.md 9 – Invoicing):
//   • First invoice = ONE service line: delivery + first period (no sales tax
//     on services unless the company turns that on). Due on the delivery day.
//   • Then every period on the delivery-date anniversary, billed in advance
//     (created `billingDaysBefore` days early, due on the period's first day).
//   • Redelivery fee (yard → customer) and pickup fee: own lines, due on the trip day.
//   • A charge is never billed twice (billingKey), and charges on unpaid
//     invoices are removed when the trip or reservation is cancelled.
// =============================================================================
import "server-only";
import { randomBytes } from "node:crypto";
import type { Db } from "@/lib/db";
import type { InvoiceLineKind, PaymentMethod, RatePeriod, RentalLocation, TaxCategory } from "@/generated/prisma/client";
import { areaFor, isTaxable, lineTax, placeContext, rateOn } from "@/server/tax";
import type { PaymentOutcome } from "@/lib/payments";

// ------------------------------------------------------------------ dates ---

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const isoOf = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, n: number) {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoOf(d);
}

/** Same day-of-month k months later; short months use their last day (Jan 31 → Feb 28). */
export function addMonths(iso: string, k: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + k;
  const ty = Math.floor(total / 12);
  const tm = total % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return isoOf(new Date(Date.UTC(ty, tm, Math.min(d, last))));
}

/**
 * First period start after `afterIso`, counting from the delivery date
 * `startIso` (anniversary billing – no partial periods).
 */
export function nextPeriodStart(startIso: string, afterIso: string, period: RatePeriod) {
  if (period === "WEEKLY") {
    let next = startIso;
    while (next <= afterIso) next = addDays(next, 7);
    return next;
  }
  if (period === "DAILY") return addDays(afterIso, 1);
  let k = 1;
  while (addMonths(startIso, k) <= afterIso) k++;
  return addMonths(startIso, k);
}

const PERIOD_WORD: Record<RatePeriod, string> = { MONTHLY: "Monthly", WEEKLY: "Weekly", DAILY: "Daily" };

// ---------------------------------------------------------------- invoices ---

export type ChargeLine = {
  kind: InvoiceLineKind;
  description: string;
  unitCents: number;
  quantity?: number;
  taxCategory: TaxCategory;
  rentalId?: string | null;
  jobId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  billingKey?: string | null;
  /** Where the box is for sales tax. Default: the rental's current place, else the job site. */
  place?: RentalLocation;
};

type TotalsSettings = { taxRentals: boolean; taxServices: boolean; taxIncluded: boolean };

/**
 * Subtotal, tax and total for a set of lines; each line taxed at its own
 * area's rate. With tax-included prices the total is the sum of the lines and
 * the tax is the part of it that is tax. Exported for tests.
 */
export function computeTotals(lines: { amountCents: number; taxCategory: TaxCategory; taxRateMilli: number }[], s: TotalsSettings) {
  const lineTaxes = lines.map((l) => (isTaxable(l.taxCategory, s) ? lineTax(l.amountCents, l.taxRateMilli, s.taxIncluded) : 0));
  const sum = lines.reduce((t, l) => t + l.amountCents, 0);
  const taxCents = lineTaxes.reduce((t, x) => t + x, 0);
  return s.taxIncluded
    ? { subtotalCents: sum - taxCents, taxCents, totalCents: sum, lineTaxes }
    : { subtotalCents: sum, taxCents, totalCents: sum + taxCents, lineTaxes };
}

type LineTax = { taxAreaId: string | null; taxRateMilli: number };

const lineData = (companyId: string, l: ChargeLine, sortOrder: number, tax: LineTax) => ({
  companyId,
  kind: l.kind,
  description: l.description,
  quantity: l.quantity ?? 1,
  unitCents: l.unitCents,
  amountCents: l.unitCents * (l.quantity ?? 1),
  taxCategory: l.taxCategory,
  rentalId: l.rentalId ?? null,
  jobId: l.jobId ?? null,
  periodStart: l.periodStart ? toDate(l.periodStart) : null,
  periodEnd: l.periodEnd ? toDate(l.periodEnd) : null,
  billingKey: l.billingKey ?? null,
  taxAreaId: tax.taxAreaId,
  taxRateMilli: tax.taxRateMilli,
  sortOrder,
});

/** Sales tax area and rate for each charge: where the box is, on the charge's date. */
export async function placeCharges(db: Db, companyId: string, projectId: string | null, issueIso: string, lines: ChargeLine[]): Promise<LineTax[]> {
  const rentalIds = [...new Set(lines.map((l) => l.rentalId).filter((x): x is string => Boolean(x)))];
  const { book, site, rentals } = await placeContext(db, companyId, projectId, rentalIds);
  return lines.map((l) => {
    const rental = l.rentalId ? rentals.get(l.rentalId) : undefined;
    const place = l.place ?? rental?.location ?? "SITE";
    const taxAreaId = areaFor(book, place, site, rental?.storageLocation?.city);
    return { taxAreaId, taxRateMilli: rateOn(book, taxAreaId, l.periodStart ?? issueIso) };
  });
}

/** Recompute an invoice's totals (and each line's tax) from its non-voided lines. */
export async function recalcInvoice(db: Db, companyId: string, invoiceId: string) {
  const inv = await db.invoice.findFirstOrThrow({ where: { id: invoiceId, companyId }, include: { lines: { where: { voidedAt: null } } } });
  if (inv.status === "VOID") return inv;
  const empty = inv.lines.length === 0 && inv.paidCents === 0;
  // Nothing left to charge: void it, keeping the amounts it had for the record.
  if (empty) return db.invoice.update({ where: { id: invoiceId }, data: { status: "VOID", voidedAt: new Date(), voidReason: "All charges were removed." } });
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { taxRentals: true, taxServices: true } });
  const { lineTaxes, ...totals } = computeTotals(inv.lines, { ...c, taxIncluded: inv.taxIncluded });
  for (const [i, l] of inv.lines.entries()) {
    if (l.taxCents !== lineTaxes[i]) await db.invoiceLine.update({ where: { id: l.id }, data: { taxCents: lineTaxes[i] } });
  }
  // Paid in full – or nothing to pay because a credit covers it all.
  const paid = inv.paidCents >= totals.totalCents && (totals.totalCents > 0 || inv.lines.length > 0);
  return db.invoice.update({
    where: { id: invoiceId },
    data: { ...totals, status: paid ? "PAID" : "OPEN", paidAt: paid ? (inv.paidAt ?? new Date()) : null },
  });
}

/** Drops lines that have already been billed (same billingKey, not voided). */
async function unbilled(db: Db, companyId: string, lines: ChargeLine[]) {
  const keys = lines.map((l) => l.billingKey).filter((k): k is string => Boolean(k));
  if (keys.length === 0) return lines;
  const existing = await db.invoiceLine.findMany({ where: { companyId, billingKey: { in: keys }, voidedAt: null }, select: { billingKey: true } });
  const done = new Set(existing.map((e) => e.billingKey));
  return lines.filter((l) => !l.billingKey || !done.has(l.billingKey));
}

/** Creates a numbered invoice. Returns null if every line was already billed. */
export async function createInvoice(
  db: Db,
  companyId: string,
  input: { customerId: string; projectId?: string | null; issueDate: string; dueDate: string; lines: ChargeLine[]; notes?: string | null; createdByUserId?: string | null },
) {
  const lines = await unbilled(db, companyId, input.lines);
  if (lines.length === 0) return null;
  // Atomic: two invoices can never get the same number.
  const c = await db.company.update({
    where: { id: companyId },
    data: { nextInvoiceNumber: { increment: 1 } },
    select: { nextInvoiceNumber: true, invoicePrefix: true, taxRentals: true, taxServices: true, taxIncluded: true },
  });
  const placed = await placeCharges(db, companyId, input.projectId ?? null, input.issueDate, lines);
  const base = lines.map((l, i) => lineData(companyId, l, i, placed[i]));
  const { lineTaxes, ...totals } = computeTotals(base, c);
  const data = base.map((l, i) => ({ ...l, taxCents: lineTaxes[i] }));
  return db.invoice.create({
    data: {
      companyId,
      customerId: input.customerId,
      projectId: input.projectId ?? null,
      number: `${c.invoicePrefix}${c.nextInvoiceNumber - 1}`,
      issueDate: toDate(input.issueDate),
      dueDate: toDate(input.dueDate),
      ...totals,
      taxIncluded: c.taxIncluded,
      payToken: randomBytes(24).toString("base64url"),
      notes: input.notes ?? null,
      createdByUserId: input.createdByUserId ?? null,
      lines: { create: data },
    },
  });
}

/**
 * Automatic charges: add to an open, unsent, unpaid invoice for the same job
 * site and due date if there is one (e.g. 3 boxes delivered together → one
 * invoice), otherwise start a new invoice.
 */
export async function addCharges(
  db: Db,
  companyId: string,
  input: { customerId: string; projectId: string; issueDate: string; dueDate: string; lines: ChargeLine[]; createdByUserId?: string | null },
) {
  const lines = await unbilled(db, companyId, input.lines);
  if (lines.length === 0) return null;
  const open = await db.invoice.findFirst({
    where: { companyId, projectId: input.projectId, status: "OPEN", paidCents: 0, sentAt: null, paymentPendingAt: null, dueDate: toDate(input.dueDate) },
    include: { _count: { select: { lines: true } } },
    orderBy: { createdAt: "desc" },
  });
  if (!open) return createInvoice(db, companyId, { ...input, lines });
  const placed = await placeCharges(db, companyId, input.projectId, input.issueDate, lines);
  await db.invoiceLine.createMany({ data: lines.map((l, i) => ({ ...lineData(companyId, l, open._count.lines + i, placed[i]), invoiceId: open.id })) });
  return recalcInvoice(db, companyId, open.id);
}

/**
 * Removes charges (e.g. trip cancelled) from invoices nobody has paid yet.
 * Invoices left with no charges become void. Returns how many charges sit on
 * paid or part-paid invoices and were left for the office to sort out.
 */
export async function removeUnpaidCharges(
  db: Db,
  companyId: string,
  where: { jobId?: string; rentalId?: string; kinds?: InvoiceLineKind[] },
) {
  const lines = await db.invoiceLine.findMany({
    where: { companyId, voidedAt: null, jobId: where.jobId, rentalId: where.rentalId, kind: where.kinds ? { in: where.kinds } : undefined },
    include: { invoice: { select: { id: true, status: true, paidCents: true, paymentPendingAt: true } } },
  });
  const touched = new Set<string>();
  let leftAlone = 0;
  for (const l of lines) {
    if (l.invoice.status !== "OPEN" || l.invoice.paidCents > 0 || l.invoice.paymentPendingAt) {
      leftAlone++;
      continue;
    }
    await db.invoiceLine.update({ where: { id: l.id }, data: { voidedAt: new Date() } });
    touched.add(l.invoice.id);
  }
  for (const id of touched) await recalcInvoice(db, companyId, id);
  return { removed: lines.length - leftAlone, leftAlone };
}

// --------------------------------------------------------- automatic charges ---

async function billingRental(db: Db, companyId: string, rentalId: string) {
  return db.rental.findFirst({
    where: { id: rentalId, companyId },
    include: { container: { select: { unitNumber: true } }, project: { select: { id: true, customerId: true } }, company: { select: { firstInvoiceLabel: true } } },
  });
}

/**
 * First invoice for a rental: delivery + first period as ONE service line.
 * `startIso` = delivery day (planned or actual). Does nothing if this rental
 * isn't billed here or was already invoiced.
 */
export async function chargeFirstInvoice(db: Db, companyId: string, rentalId: string, startIso: string, todayIso: string, opts: { jobId?: string; userId?: string | null; force?: boolean } = {}) {
  const r = await billingRental(db, companyId, rentalId);
  if (!r || (!r.autoBill && !opts.force)) return null;
  const nextStart = nextPeriodStart(startIso, startIso, r.ratePeriod);
  return addCharges(db, companyId, {
    customerId: r.project.customerId,
    projectId: r.project.id,
    issueDate: todayIso,
    dueDate: startIso < todayIso ? todayIso : startIso,
    createdByUserId: opts.userId,
    lines: [
      {
        kind: "FIRST_SERVICE",
        description: `${r.company.firstInvoiceLabel} – box ${r.container.unitNumber}`,
        unitCents: r.rateCents + (r.deliveryFeeCents ?? 0),
        taxCategory: "SERVICE",
        place: "SITE",
        rentalId: r.id,
        jobId: opts.jobId ?? null,
        periodStart: startIso,
        periodEnd: addDays(nextStart, -1),
        billingKey: `first:${r.id}`,
      },
    ],
  });
}

/** Fee for a scheduled trip: redelivery (yard → customer) or pickup. */
export async function chargeTripFee(
  db: Db,
  companyId: string,
  job: { id: string; type: string; rentalId: string | null; scheduledDate: Date; deliverTo: string | null },
  todayIso: string,
  userId?: string | null,
) {
  if (!job.rentalId || (job.type !== "FROM_STORAGE" && job.type !== "PICKUP")) return null;
  const r = await billingRental(db, companyId, job.rentalId);
  if (!r || !r.autoBill) return null;
  const isRedelivery = job.type === "FROM_STORAGE";
  const fee = isRedelivery ? r.redeliveryFeeCents : r.pickupFeeCents;
  if (!fee) return null;
  const date = isoOf(job.scheduledDate);
  return addCharges(db, companyId, {
    customerId: r.project.customerId,
    projectId: r.project.id,
    issueDate: todayIso,
    dueDate: date < todayIso ? todayIso : date,
    createdByUserId: userId,
    lines: [
      {
        kind: isRedelivery ? "REDELIVERY" : "PICKUP",
        description: isRedelivery
          ? `Redelivery from our yard${job.deliverTo === "SITE" ? "" : " to your new address"} – box ${r.container.unitNumber}`
          : `Pickup – box ${r.container.unitNumber}`,
        unitCents: fee,
        taxCategory: "SERVICE",
        rentalId: r.id,
        jobId: job.id,
        billingKey: isRedelivery ? `redelivery:${job.id}` : `pickup:${r.id}`,
        // Redelivery is taxed where the box is going; pickup where it is now.
        place: isRedelivery ? (job.deliverTo === "SITE" ? "SITE" : "NEW_ADDRESS") : undefined,
      },
    ],
  });
}

/** When a box is delivered: start the monthly cycle from the delivery date. */
export async function startBillingCycle(db: Db, companyId: string, rentalId: string, deliveredIso: string) {
  const r = await db.rental.findFirst({ where: { id: rentalId, companyId }, select: { autoBill: true, nextBillDate: true, ratePeriod: true } });
  if (!r?.autoBill || r.nextBillDate) return;
  await db.rental.update({ where: { id: rentalId }, data: { nextBillDate: toDate(nextPeriodStart(deliveredIso, deliveredIso, r.ratePeriod)) } });
}

/**
 * The daily billing run for one company: creates invoices for every period
 * starting within the next `billingDaysBefore` days.
 */
export async function runBilling(db: Db, companyId: string, todayIso: string) {
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { billingAutoCreate: true, billingDaysBefore: true } });
  if (!c.billingAutoCreate) return { rentals: 0, charges: 0, off: true };
  const horizon = addDays(todayIso, c.billingDaysBefore);
  const rentals = await db.rental.findMany({
    where: { companyId, status: "ACTIVE", autoBill: true, archivedAt: null, ratePeriod: { in: ["MONTHLY", "WEEKLY"] }, nextBillDate: { lte: toDate(horizon) } },
    include: {
      container: { select: { unitNumber: true } },
      project: { select: { id: true, customerId: true } },
      jobs: { where: { type: "PICKUP", status: { in: ["SCHEDULED", "EN_ROUTE"] }, archivedAt: null }, select: { scheduledDate: true } },
    },
  });
  let charges = 0;
  for (const r of rentals) {
    if (!r.startDate || !r.nextBillDate) continue;
    const start = isoOf(r.startDate);
    const pickup = r.jobs[0] ? isoOf(r.jobs[0].scheduledDate) : null;
    let next = isoOf(r.nextBillDate);
    for (let i = 0; i < 6 && next <= horizon; i++) {
      if (pickup && pickup <= next) break; // leaving before this period starts
      const after = nextPeriodStart(start, next, r.ratePeriod);
      const added = await addCharges(db, companyId, {
        customerId: r.project.customerId,
        projectId: r.project.id,
        issueDate: todayIso,
        dueDate: next,
        lines: [
          {
            kind: "RENT",
            description: `${PERIOD_WORD[r.ratePeriod]} storage – box ${r.container.unitNumber}`,
            unitCents: r.rateCents,
            taxCategory: "RENTAL",
            rentalId: r.id,
            periodStart: next,
            periodEnd: addDays(after, -1),
            billingKey: `rent:${r.id}:${next}`,
          },
        ],
      });
      if (added) charges++;
      next = after;
    }
    await db.rental.update({ where: { id: r.id }, data: { nextBillDate: toDate(next) } });
    // Pickup inside a period just billed: charge only the 1/3 or 2/3 used.
    if (pickup) await settleFinalRent(db, companyId, r.id);
  }
  return { rentals: rentals.length, charges };
}

// ------------------------------------------------ end-of-rental proration ---
//
// The last period is charged in thirds, by days from the period's first day
// to the pickup day: 1–10 days → 1/3, 11–20 → 2/3, 21+ → full. Pickup on the
// first day itself → nothing. Only at the END of a rental (docs/PLAN.md 9).
//   • Not paid yet → that rent charge is lowered.
//   • Already paid → a credit for the unused part goes on the pickup invoice
//     (never below zero); anything left over is shown as a refund due.

/** Thirds of the period to charge (0–3). Exported for tests. */
export function prorateThirds(periodStartIso: string, pickupIso: string) {
  const days = Math.round((toDate(pickupIso).getTime() - toDate(periodStartIso).getTime()) / 86_400_000);
  if (days <= 0) return 0;
  if (days <= 10) return 1;
  if (days <= 20) return 2;
  return 3;
}

const THIRDS_WORD = ["", "1/3", "2/3", ""];
const shortDay = (iso: string) => toDate(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const SUFFIX = / \((?:1\/3|2\/3) of the period – picked up [^)]*\)$/;

/** The pickup day that ends this rental: the actual one, else the scheduled trip. */
async function pickupDateOf(db: Db, companyId: string, rentalId: string) {
  const r = await db.rental.findFirst({
    where: { id: rentalId, companyId },
    select: {
      status: true,
      endDate: true,
      jobs: { where: { type: "PICKUP", status: { in: ["SCHEDULED", "EN_ROUTE"] }, archivedAt: null }, select: { scheduledDate: true }, take: 1 },
    },
  });
  if (!r) return null;
  if (r.status === "ENDED" && r.endDate) return isoOf(r.endDate);
  return r.jobs[0] ? isoOf(r.jobs[0].scheduledDate) : null;
}

const isUnpaid = (inv: { status: string; paidCents: number; paymentPendingAt: Date | null }) =>
  inv.status === "OPEN" && inv.paidCents === 0 && !inv.paymentPendingAt;

/** What the final period should cost, line by line. */
async function finalRentPlan(db: Db, companyId: string, rentalId: string) {
  const pickupIso = await pickupDateOf(db, companyId, rentalId);
  const lines = await db.invoiceLine.findMany({
    where: { companyId, rentalId, kind: "RENT", voidedAt: null, periodStart: { not: null }, invoice: { status: { not: "VOID" } } },
    include: { invoice: { select: { id: true, status: true, paidCents: true, paymentPendingAt: true } } },
  });
  return {
    pickupIso,
    lines: lines.map((l) => {
      const start = isoOf(l.periodStart!);
      const end = l.periodEnd ? isoOf(l.periodEnd) : start;
      const thirds = pickupIso && pickupIso <= end ? prorateThirds(start, pickupIso) : 3;
      const full = l.unitCents * l.quantity;
      return { line: l, thirds, targetCents: Math.round((full * thirds) / 3), unpaid: isUnpaid(l.invoice) };
    }),
  };
}

/**
 * Re-prices the last period after a pickup is scheduled, moved, cancelled or
 * done. Safe to run any number of times. Returns the refund still due (cents).
 */
export async function settleFinalRent(db: Db, companyId: string, rentalId: string) {
  const { pickupIso, lines } = await finalRentPlan(db, companyId, rentalId);
  const touched = new Set<string>();
  let credit = 0;
  // The credit reverses rent, so it's taxed like that rent (same place and rate).
  let creditTax = { taxAreaId: null as string | null, taxRateMilli: 0 };
  for (const { line, thirds, targetCents, unpaid } of lines) {
    if (!unpaid) {
      const over = Math.max(0, line.amountCents - targetCents);
      if (over > 0) creditTax = { taxAreaId: line.taxAreaId, taxRateMilli: line.taxRateMilli };
      credit += over;
      continue;
    }
    const base = line.description.replace(SUFFIX, "");
    const description = thirds === 1 || thirds === 2 ? `${base} (${THIRDS_WORD[thirds]} of the period – picked up ${shortDay(pickupIso!)})` : base;
    if (thirds === 0) {
      // Leaving before this period starts: drop it, and let the daily run
      // bill it again if the pickup is later cancelled.
      await db.invoiceLine.update({ where: { id: line.id }, data: { voidedAt: new Date() } });
      await db.rental.updateMany({ where: { id: rentalId, nextBillDate: { gt: line.periodStart! } }, data: { nextBillDate: line.periodStart! } });
    } else if (line.amountCents !== targetCents || line.description !== description) {
      await db.invoiceLine.update({ where: { id: line.id }, data: { amountCents: targetCents, description } });
    } else continue;
    touched.add(line.invoice.id);
  }
  for (const id of touched) await recalcInvoice(db, companyId, id);

  // Credit for paid-up storage that won't be used: re-placed each time.
  await removeUnpaidCharges(db, companyId, { rentalId, kinds: ["CREDIT"] });
  const kept = await db.invoiceLine.aggregate({ where: { companyId, rentalId, kind: "CREDIT", voidedAt: null }, _sum: { amountCents: true } });
  let remaining = credit + (kept._sum.amountCents ?? 0); // kept credits are negative
  if (remaining > 0 && pickupIso) {
    const pickupLine = await db.invoiceLine.findFirst({
      where: { companyId, rentalId, kind: "PICKUP", voidedAt: null, invoice: { status: "OPEN", paidCents: 0, paymentPendingAt: null } },
      include: { invoice: { include: { lines: { where: { voidedAt: null } } } }, rental: { select: { container: { select: { unitNumber: true } } } } },
    });
    if (pickupLine) {
      const room = pickupLine.invoice.lines.reduce((s, l) => s + l.amountCents, 0);
      const amount = Math.min(remaining, room);
      if (amount > 0) {
        await db.invoiceLine.create({
          data: {
            companyId,
            invoiceId: pickupLine.invoiceId,
            rentalId,
            kind: "CREDIT",
            description: `Credit: unused storage already paid for – box ${pickupLine.rental?.container.unitNumber ?? ""}`.trim(),
            quantity: 1,
            unitCents: -amount,
            amountCents: -amount,
            taxCategory: "RENTAL",
            ...creditTax,
            sortOrder: pickupLine.invoice.lines.length,
          },
        });
        await recalcInvoice(db, companyId, pickupLine.invoiceId);
        remaining -= amount;
      }
    }
  }
  return { refundDueCents: Math.max(0, remaining) };
}

/** Read-only: how the last period is priced and any refund due (for the rental page). */
export async function finalRentSummary(db: Db, companyId: string, rentalId: string) {
  const { pickupIso, lines } = await finalRentPlan(db, companyId, rentalId);
  if (!pickupIso) return null;
  const last = lines.find((l) => l.thirds < 3);
  const paidOver = lines.filter((l) => !l.unpaid).reduce((s, l) => s + Math.max(0, l.line.amountCents - l.targetCents), 0);
  const credits = await db.invoiceLine.aggregate({ where: { companyId, rentalId, kind: "CREDIT", voidedAt: null }, _sum: { amountCents: true } });
  return {
    pickupIso,
    thirds: last ? last.thirds : null,
    creditedCents: -(credits._sum.amountCents ?? 0),
    refundDueCents: Math.max(0, paidOver + (credits._sum.amountCents ?? 0)),
  };
}

// ---------------------------------------------------------------- payments ---

/** Records money received. Safe to call twice for the same provider payment. */
export async function applyPayment(
  db: Db,
  companyId: string,
  invoiceId: string,
  p: { amountCents: number; method: PaymentMethod; provider?: string | null; providerRef?: string | null; receivedAt?: Date; recordedByUserId?: string | null; note?: string | null },
) {
  if (p.provider && p.providerRef) {
    const dup = await db.payment.findFirst({ where: { provider: p.provider, providerRef: p.providerRef } });
    if (dup) return { duplicate: true as const };
  }
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId } });
  if (!inv) throw new Error("Invoice not found.");
  if (p.amountCents <= 0) throw new Error("Enter an amount above zero.");
  await db.payment.create({
    data: {
      companyId,
      invoiceId,
      amountCents: p.amountCents,
      method: p.method,
      provider: p.provider ?? null,
      providerRef: p.providerRef ?? null,
      receivedAt: p.receivedAt ?? new Date(),
      recordedByUserId: p.recordedByUserId ?? null,
      note: p.note ?? null,
    },
  });
  const paidCents = inv.paidCents + p.amountCents;
  const paid = inv.status !== "VOID" && paidCents >= inv.totalCents;
  await db.invoice.update({
    where: { id: invoiceId },
    data: { paidCents, paymentPendingAt: null, paymentPendingMethod: null, ...(paid ? { status: "PAID", paidAt: inv.paidAt ?? new Date() } : {}) },
  });
  return { duplicate: false as const, paid };
}

/** Applies what the payment provider told us (webhook or customer's return). */
export async function applyOutcome(db: Db, providerId: string, o: PaymentOutcome) {
  const inv = await db.invoice.findFirst({ where: { id: o.invoiceId, companyId: o.companyId }, select: { id: true } });
  if (!inv) return "unknown-invoice";
  if (o.kind === "paid") {
    const r = await applyPayment(db, o.companyId, o.invoiceId, { amountCents: o.amountCents, method: o.method, provider: providerId, providerRef: o.reference });
    return r.duplicate ? "already-recorded" : "recorded";
  }
  if (o.kind === "processing") {
    await db.invoice.updateMany({ where: { id: o.invoiceId, status: "OPEN" }, data: { paymentPendingAt: new Date(), paymentPendingMethod: o.method } });
    return "pending";
  }
  await db.invoice.updateMany({ where: { id: o.invoiceId }, data: { paymentPendingAt: null, paymentPendingMethod: null } });
  return "failed";
}
