// =============================================================================
// Rentals: one container on one job site, with its own dates and price.
//
//   RESERVED ──deliver──► ACTIVE (at SITE) ──to storage──► ACTIVE (in STORAGE)
//       │                     │                                  │
//    cancel                 pick up            deliver to new address / back to site
//       ▼                     ▼                                  ▼
//   CANCELLED               ENDED  ◄────────pick up───── ACTIVE (at NEW_ADDRESS)
//
// Every step updates the container's status/location and writes to its
// permanent history. Phase 7 (scheduling) will run these same steps when a
// driver completes a job.
// =============================================================================
import "server-only";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { optionalDate, optionalText } from "@/server/forms";
import { canEditCustomers, requirePermission } from "@/server/permissions";
import type { ContainerEventType, ContainerStatus, Prisma, RentalLocation } from "@/generated/prisma/client";
import { chargeFirstInvoice, removeUnpaidCharges, settleFinalRent, startBillingCycle } from "@/server/billing";

export const OPEN_STATUSES = ["RESERVED", "ACTIVE"] as const;

// ----------------------------------------------------------------- helpers ---

/** Today's date in the company's time zone, as YYYY-MM-DD. */
export function dateIn(timeZone: string, at: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
export const todayIn = (timeZone: string) => dateIn(timeZone, new Date());
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dateField = z.iso.date("Enter a valid date.");

export const money = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/[$,\s]/g, "") : ""))
  .refine((v) => v === "" || /^\d+(\.\d{1,2})?$/.test(v), "Enter an amount like 185 or 185.50")
  .transform((v) => (v === "" ? null : Math.round(Number(v) * 100)));

async function loadRental(db: Db, session: Session, id: string) {
  const r = await db.rental.findFirst({
    where: { id, companyId: session.company.id },
    include: { container: true, project: true },
  });
  if (!r) throw new Error("Rental not found.");
  return r;
}

async function checkYard(db: Db, session: Session, yardId: string) {
  const ok = await db.location.count({ where: { id: yardId, companyId: session.company.id, archivedAt: null } });
  if (!ok) throw new Error("That yard doesn't belong to this company.");
}

async function event(
  db: Db,
  session: Session,
  r: { id: string; companyId: string; containerId: string; projectId: string },
  e: {
    type: ContainerEventType;
    date: string;
    fromStatus?: ContainerStatus;
    toStatus?: ContainerStatus;
    toLocationId?: string | null;
    notes?: string | null;
    details?: Prisma.InputJsonValue;
    jobId?: string;
  },
) {
  const { date, ...rest } = e;
  await db.containerEvent.create({
    data: {
      companyId: r.companyId,
      containerId: r.containerId,
      rentalId: r.id,
      projectId: r.projectId,
      // Use the chosen date; if it's today, use the actual time.
      occurredAt: date === todayIn(session.company.timeZone) ? new Date() : toDate(date),
      recordedByUserId: session.userId,
      ...rest,
    },
  });
}

async function inspection(
  db: Db,
  session: Session,
  r: { id: string; companyId: string; containerId: string; projectId: string },
  date: string,
  cleanliness: string | null,
  note: string | null,
  jobId?: string,
) {
  if (!cleanliness) return;
  await event(db, session, r, { type: "INSPECTED", date, notes: note, details: { cleanliness }, jobId });
}

const cleanlinessField = z
  .enum(["CLEAN", "NEEDS_SWEEP", "NEEDS_WASH", ""])
  .optional()
  .transform((v) => v || null);

// ------------------------------------------------------------------ reads ---

export async function getNewRentalOptions(session: Session, projectId: string) {
  if (!z.uuid().safeParse(projectId).success) return null;
  return withUser(session.userId, async (db) => {
    const site = await db.project.findFirst({
      where: { id: projectId, companyId: session.company.id, archivedAt: null },
      include: { customer: { select: { id: true, displayName: true } } },
    });
    if (!site) return null;
    const containers = await db.container.findMany({
      where: { companyId: session.company.id, archivedAt: null, status: "AVAILABLE" },
      orderBy: { unitNumber: "asc" },
      select: {
        id: true,
        unitNumber: true,
        condition: true,
        containerType: {
          select: { id: true, name: true, defaultMonthlyRateCents: true, defaultDeliveryFeeCents: true, defaultPickupFeeCents: true },
        },
        currentLocation: { select: { name: true } },
        issues: { where: { status: "OPEN" }, select: { type: true, severity: true } },
      },
    });
    // Boxes in good shape first.
    containers.sort((a, b) => Number(a.issues.length > 0) - Number(b.issues.length > 0));
    return { site, containers };
  });
}

export async function getYards(session: Session) {
  return withUser(session.userId, (db) =>
    db.location.findMany({
      where: { companyId: session.company.id, archivedAt: null },
      orderBy: [{ currentContainers: { _count: "desc" } }, { name: "asc" }], // busiest yard first: it's the default choice
      select: { id: true, name: true },
    }),
  );
}

export async function getRental(session: Session, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return withUser(session.userId, async (db) => {
    const rental = await db.rental.findFirst({
      where: { id, companyId: session.company.id },
      include: {
        container: { select: { id: true, unitNumber: true, status: true, containerType: { select: { name: true } } } },
        project: {
          include: { customer: { select: { id: true, displayName: true, phone: true } } },
        },
        storageLocation: { select: { id: true, name: true } },
      },
    });
    if (!rental) return null;
    const events = await db.containerEvent.findMany({
      where: { rentalId: id },
      orderBy: { occurredAt: "desc" },
      include: {
        recordedBy: { select: { fullName: true, email: true } },
        toLocation: { select: { name: true } },
      },
    });
    return { rental, events };
  });
}

export type RentalFilter = "open" | "reserved" | "site" | "storage" | "new-address" | "ended";

export async function listRentals(session: Session, filter: RentalFilter, q?: string) {
  const where: Prisma.RentalWhereInput = { companyId: session.company.id, archivedAt: null };
  switch (filter) {
    case "reserved":
      where.status = "RESERVED";
      break;
    case "site":
      where.status = "ACTIVE";
      where.location = "SITE";
      break;
    case "storage":
      where.status = "ACTIVE";
      where.location = "STORAGE";
      break;
    case "new-address":
      where.status = "ACTIVE";
      where.location = "NEW_ADDRESS";
      break;
    case "ended":
      where.status = { in: ["ENDED", "CANCELLED"] };
      break;
    default:
      where.status = { in: [...OPEN_STATUSES] };
  }
  const term = q?.trim();
  if (term) {
    where.OR = [
      { container: { unitNumber: { contains: term, mode: "insensitive" } } },
      { project: { name: { contains: term, mode: "insensitive" } } },
      { project: { customer: { displayName: { contains: term, mode: "insensitive" } } } },
    ];
  }
  return withUser(session.userId, (db) =>
    db.rental.findMany({
      where,
      orderBy: filter === "storage" ? [{ storedSince: "asc" }] : filter === "ended" ? [{ updatedAt: "desc" }] : [{ startDate: "asc" }, { createdAt: "asc" }],
      take: 500,
      select: {
        id: true,
        status: true,
        location: true,
        startDate: true,
        endDate: true,
        plannedStartDate: true,
        storedSince: true,
        rateCents: true,
        ratePeriod: true,
        container: { select: { id: true, unitNumber: true } },
        project: { select: { id: true, name: true, customer: { select: { id: true, displayName: true } } } },
        storageLocation: { select: { name: true } },
      },
    }),
  );
}

export async function getRentalCounts(session: Session) {
  return withUser(session.userId, async (db) => {
    const groups = await db.rental.groupBy({
      by: ["status", "location"],
      where: { companyId: session.company.id, status: { in: [...OPEN_STATUSES] } },
      _count: { _all: true },
    });
    const n = (s: string, l?: RentalLocation) =>
      groups.filter((g) => g.status === s && (!l || g.location === l)).reduce((a, g) => a + g._count._all, 0);
    // Stored for more than 6 months (about 183 days)
    const cutoff = new Date(Date.now() - 183 * 24 * 3600 * 1000);
    const longStorage = await db.rental.count({
      where: { companyId: session.company.id, status: "ACTIVE", location: "STORAGE", storedSince: { lte: cutoff } },
    });
    return {
      reserved: n("RESERVED"),
      atSite: n("ACTIVE", "SITE"),
      inStorage: n("ACTIVE", "STORAGE"),
      atNewAddress: n("ACTIVE", "NEW_ADDRESS"),
      longStorage,
    };
  });
}

// ------------------------------------------------------------- new rentals ---

export const newRentalSchema = z
  .object({
    containerIds: z.array(z.uuid()).min(1, "Choose at least one box.").max(20),
    rate: money.refine((v) => v !== null, "Enter the rate."),
    ratePeriod: z.enum(["MONTHLY", "WEEKLY", "DAILY"]),
    deliveryFee: money,
    pickupFee: money,
    plannedStartDate: optionalDate,
    placementNotes: optionalText(1000),
    doorFacing: z.enum(["TOWARD_HOUSE", "TOWARD_STREET", "OTHER", ""]).optional().transform((v) => v || null),
    alreadyDelivered: z
      .string()
      .optional()
      .transform((v) => v === "on" || v === "true"),
    deliveredOn: z.string().trim().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.alreadyDelivered && !(v.deliveredOn && dateField.safeParse(v.deliveredOn).success)) {
      ctx.addIssue({ code: "custom", path: ["deliveredOn"], message: "Enter the date it was delivered." });
    }
  });

export async function createRentals(session: Session, projectId: string, input: z.infer<typeof newRentalSchema>) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const site = await db.project.findFirst({
      where: { id: projectId, companyId: session.company.id, archivedAt: null },
    });
    if (!site) throw new Error("Job site not found.");
    if (site.status === "COMPLETED" || site.status === "CANCELLED") {
      throw new Error("This job site is closed. Reopen it (set it to Active) before adding boxes.");
    }

    const created: string[] = [];
    for (const containerId of input.containerIds) {
      const c = await db.container.findFirst({
        where: { id: containerId, companyId: session.company.id, archivedAt: null },
        include: { containerType: { select: { defaultRedeliveryFeeCents: true } } },
      });
      if (!c) throw new Error("A chosen box was not found.");
      if (c.status !== "AVAILABLE") throw new Error(`${c.unitNumber} is no longer available (it's ${c.status.toLowerCase().replace("_", " ")}).`);

      const delivered = input.alreadyDelivered && input.deliveredOn;
      const rental = await db.rental.create({
        data: {
          companyId: site.companyId,
          projectId,
          containerId,
          status: delivered ? "ACTIVE" : "RESERVED",
          location: "SITE",
          plannedStartDate: input.plannedStartDate,
          startDate: delivered ? toDate(input.deliveredOn!) : null,
          rateCents: input.rate!,
          ratePeriod: input.ratePeriod,
          deliveryFeeCents: input.deliveryFee,
          pickupFeeCents: input.pickupFee,
          redeliveryFeeCents: c.containerType?.defaultRedeliveryFeeCents ?? null,
          // Existing rentals entered here are still billed elsewhere (e.g. Square).
          autoBill: !delivered,
          placementNotes: input.placementNotes,
          doorFacing: input.doorFacing ?? site.doorFacing,
        },
      });
      const r = { id: rental.id, companyId: rental.companyId, containerId, projectId };

      if (delivered) {
        await db.container.update({
          where: { id: containerId },
          data: { status: "ON_RENT", currentProjectId: projectId, currentLocationId: null },
        });
        await event(db, session, r, {
          type: "DELIVERED",
          date: input.deliveredOn!,
          fromStatus: c.status,
          toStatus: "ON_RENT",
          notes: "Entered as an existing rental (already delivered).",
        });
      } else {
        await db.container.update({ where: { id: containerId }, data: { status: "RESERVED" } });
        await event(db, session, r, {
          type: "STATUS_CHANGED",
          date: todayIn(session.company.timeZone),
          fromStatus: c.status,
          toStatus: "RESERVED",
          notes: `Reserved for ${site.name}`,
        });
      }
      await audit(db, session, { action: "create", entityType: "Rental", entityId: rental.id, after: rental });
      created.push(rental.id);
    }

    // Booking a box makes a quote an active job site.
    if (site.status === "QUOTE") {
      await db.project.update({ where: { id: projectId }, data: { status: "ACTIVE" } });
    }
    return created;
  });
}

// ------------------------------------------------------------- movements ---

export const moveSchema = z.object({
  date: dateField,
  yardId: z.string().trim().optional(),
  to: z.enum(["SITE", "NEW_ADDRESS"]).optional(),
  cleanliness: cleanlinessField,
  note: optionalText(1000),
});
export type MoveInput = z.infer<typeof moveSchema>;

function requireState(
  r: { status: string; location: string },
  allowed: { status: string; locations?: string[] },
  message: string,
) {
  if (r.status !== allowed.status || (allowed.locations && !allowed.locations.includes(r.location))) {
    throw new Error(message);
  }
}

/** Reserved box delivered to the job site. */
/** Runs inside an existing transaction (also used when a scheduled job is completed). */
export async function markDeliveredTx(
  db: Db,
  session: Session,
  rentalId: string,
  input: MoveInput,
  opts: { jobId?: string } = {},
) {
  const r = await loadRental(db, session, rentalId);
  requireState(r, { status: "RESERVED" }, "Only a reserved box can be marked delivered.");
  await db.rental.update({ where: { id: r.id }, data: { status: "ACTIVE", location: "SITE", startDate: toDate(input.date) } });
  await db.container.update({
    where: { id: r.containerId },
    data: { status: "ON_RENT", currentProjectId: r.projectId, currentLocationId: null },
  });
  await event(db, session, r, {
    jobId: opts.jobId, type: "DELIVERED", date: input.date, fromStatus: r.container.status, toStatus: "ON_RENT", notes: input.note });
  await inspection(db, session, r, input.date, input.cleanliness, "Condition at delivery", opts.jobId);
  // Billing: make sure the first invoice exists, then start the monthly cycle
  // from the actual delivery date.
  await chargeFirstInvoice(db, session.company.id, r.id, input.date, todayIn(session.company.timeZone), { jobId: opts.jobId, userId: session.userId });
  await startBillingCycle(db, session.company.id, r.id, input.date);
  if (r.project.status === "QUOTE") await db.project.update({ where: { id: r.projectId }, data: { status: "ACTIVE" } });
}

export async function markDelivered(session: Session, rentalId: string, input: MoveInput) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, (db) => markDeliveredTx(db, session, rentalId, input));
}

/** Full box brought from the customer to our yard for storage. */
/** Runs inside an existing transaction (also used when a scheduled job is completed). */
export async function moveToStorageTx(
  db: Db,
  session: Session,
  rentalId: string,
  input: MoveInput,
  opts: { jobId?: string } = {},
) {
  const r = await loadRental(db, session, rentalId);
  requireState(r, { status: "ACTIVE", locations: ["SITE", "NEW_ADDRESS"] }, "Only a box at the customer's address can go to storage.");
  if (!input.yardId) throw new Error("Choose the storage yard.");
  await checkYard(db, session, input.yardId);
  await db.rental.update({
    where: { id: r.id },
    data: { location: "STORAGE", storedSince: toDate(input.date), storageLocationId: input.yardId },
  });
  await db.container.update({
    where: { id: r.containerId },
    data: { status: "IN_STORAGE", currentLocationId: input.yardId, currentProjectId: r.projectId },
  });
  await event(db, session, r, {
    jobId: opts.jobId,
    type: "RELOCATED",
    date: input.date,
    fromStatus: r.container.status,
    toStatus: "IN_STORAGE",
    toLocationId: input.yardId,
    notes: input.note ?? "Moved to storage yard (full).",
  });
}

export async function moveToStorage(session: Session, rentalId: string, input: MoveInput) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, (db) => moveToStorageTx(db, session, rentalId, input));
}

/** Stored box delivered back out: to the new address (moving) or the original site. */
/** Runs inside an existing transaction (also used when a scheduled job is completed). */
export async function deliverFromStorageTx(
  db: Db,
  session: Session,
  rentalId: string,
  input: MoveInput,
  opts: { jobId?: string } = {},
) {
  const r = await loadRental(db, session, rentalId);
  requireState(r, { status: "ACTIVE", locations: ["STORAGE"] }, "Only a box in storage can be delivered from storage.");
  const to: RentalLocation = input.to ?? "NEW_ADDRESS";
  if (to === "NEW_ADDRESS" && !r.project.newAddressLine1) {
    throw new Error("This job site has no new address yet. Add it on the job site first.");
  }
  await db.rental.update({ where: { id: r.id }, data: { location: to, storageLocationId: null } });
  await db.container.update({
    where: { id: r.containerId },
    data: { status: "ON_RENT", currentLocationId: null, currentProjectId: r.projectId },
  });
  await event(db, session, r, {
    jobId: opts.jobId,
    type: "DELIVERED",
    date: input.date,
    fromStatus: "IN_STORAGE",
    toStatus: "ON_RENT",
    notes: input.note,
    details: { from: "STORAGE", to },
  });
}

export async function deliverFromStorage(session: Session, rentalId: string, input: MoveInput) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, (db) => deliverFromStorageTx(db, session, rentalId, input));
}

/** Box picked up and returned to the yard: the rental ends. */
/** Runs inside an existing transaction (also used when a scheduled job is completed). */
export async function endRentalTx(
  db: Db,
  session: Session,
  rentalId: string,
  input: MoveInput,
  opts: { jobId?: string } = {},
) {
  const r = await loadRental(db, session, rentalId);
  requireState(r, { status: "ACTIVE" }, "Only an active rental can be ended.");
  const yardId = input.yardId || r.storageLocationId;
  if (!yardId) throw new Error("Choose the yard the box returns to.");
  await checkYard(db, session, yardId);
  await db.rental.update({ where: { id: r.id }, data: { status: "ENDED", endDate: toDate(input.date) } });
  // Billing: price the last period by the actual pickup day.
  await settleFinalRent(db, session.company.id, r.id);
  await db.container.update({
    where: { id: r.containerId },
    data: { status: "AVAILABLE", currentLocationId: yardId, currentProjectId: null },
  });
  await event(db, session, r, {
    jobId: opts.jobId,
    type: "PICKED_UP",
    date: input.date,
    fromStatus: r.container.status,
    toStatus: "AVAILABLE",
    toLocationId: yardId,
    notes: input.note,
    details: { from: r.location },
  });
  await inspection(db, session, r, input.date, input.cleanliness, "Condition at pickup", opts.jobId);
}

export async function endRental(session: Session, rentalId: string, input: MoveInput) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, (db) => endRentalTx(db, session, rentalId, input));
}

export async function cancelReservation(session: Session, rentalId: string, note: string | null) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const r = await loadRental(db, session, rentalId);
    requireState(r, { status: "RESERVED" }, "Only a reservation can be cancelled. For a delivered box, use Pick up.");
    await db.rental.update({ where: { id: r.id }, data: { status: "CANCELLED" } });
    await db.container.update({ where: { id: r.containerId }, data: { status: "AVAILABLE" } });
    await removeUnpaidCharges(db, session.company.id, { rentalId: r.id });
    await event(db, session, r, {
      type: "STATUS_CHANGED",
      date: todayIn(session.company.timeZone),
      fromStatus: "RESERVED",
      toStatus: "AVAILABLE",
      notes: note ?? "Reservation cancelled.",
    });
    await audit(db, session, { action: "update", entityType: "Rental", entityId: r.id, after: { status: "CANCELLED" } });
  });
}

// ------------------------------------------------------------------ terms ---

export const termsSchema = z.object({
  rate: money.refine((v) => v !== null, "Enter the rate."),
  ratePeriod: z.enum(["MONTHLY", "WEEKLY", "DAILY"]),
  deliveryFee: money,
  pickupFee: money,
  plannedEndDate: optionalDate,
  placementNotes: optionalText(1000),
  doorFacing: z.enum(["TOWARD_HOUSE", "TOWARD_STREET", "OTHER", ""]).optional().transform((v) => v || null),
  notes: optionalText(5000),
});

export async function updateTerms(session: Session, rentalId: string, input: z.infer<typeof termsSchema>) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const before = await loadRental(db, session, rentalId);
    const after = await db.rental.update({
      where: { id: rentalId },
      data: {
        rateCents: input.rate!,
        ratePeriod: input.ratePeriod,
        deliveryFeeCents: input.deliveryFee,
        pickupFeeCents: input.pickupFee,
        plannedEndDate: input.plannedEndDate,
        placementNotes: input.placementNotes,
        doorFacing: input.doorFacing,
        notes: input.notes,
      },
    });
    const { container: _c, project: _p, ...beforeRow } = before;
    void _c;
    void _p;
    await audit(db, session, { action: "update", entityType: "Rental", entityId: rentalId, before: beforeRow, after });
  });
}

// --------------------------------------------------------- container types ---

export const containerTypeSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(60),
  lengthFt: z.coerce.number().positive("Enter the length.").max(60),
  widthFt: z.coerce.number().positive("Enter the width.").max(20),
  heightFt: z.coerce.number().positive("Enter the height.").max(20),
  monthlyRate: money,
  deliveryFee: money,
  pickupFee: money,
  redeliveryFee: money,
});

export async function listContainerTypes(session: Session) {
  return withUser(session.userId, (db) =>
    db.containerType.findMany({
      where: { companyId: session.company.id, archivedAt: null },
      orderBy: { name: "asc" },
      include: { _count: { select: { containers: { where: { archivedAt: null, status: { not: "RETIRED" } } } } } },
    }),
  );
}

export async function saveContainerType(
  session: Session,
  id: string | null,
  input: z.infer<typeof containerTypeSchema>,
  canManage: boolean,
) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const data = {
      name: input.name,
      lengthFt: input.lengthFt,
      widthFt: input.widthFt,
      heightFt: input.heightFt,
      defaultMonthlyRateCents: input.monthlyRate,
      defaultDeliveryFeeCents: input.deliveryFee,
      defaultPickupFeeCents: input.pickupFee,
      defaultRedeliveryFeeCents: input.redeliveryFee,
    };
    if (id) {
      const before = await db.containerType.findFirst({ where: { id, companyId: session.company.id } });
      if (!before) throw new Error("Container type not found.");
      const after = await db.containerType.update({ where: { id }, data });
      await audit(db, session, { action: "update", entityType: "ContainerType", entityId: id, before, after });
    } else {
      const created = await db.containerType.create({ data: { ...data, companyId: session.company.id } });
      await audit(db, session, { action: "create", entityType: "ContainerType", entityId: created.id, after: created });
    }
  });
}
