// =============================================================================
// Scheduling: jobs (trips) for rentals.
//
//   Rental stage            → possible job
//   Reserved                → DELIVERY       (yard → job site)
//   At job site/new address → TO_STORAGE     (customer → our yard, stays rented)
//                           → PICKUP         (customer → yard, rental ends)
//   In storage              → FROM_STORAGE   (yard → new address or back to site)
//
// Completing a job runs the matching rental move, so the box's status,
// location and history update automatically (one transaction).
// =============================================================================
import "server-only";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { optionalText } from "@/server/forms";
import { canEditCustomers, canReportIssues, requirePermission } from "@/server/permissions";
import { deliverFromStorageTx, endRentalTx, markDeliveredTx, moveToStorageTx, todayIn } from "@/server/rentals";
import type { JobType, Prisma, RentalLocation, RentalStatus } from "@/generated/prisma/client";

export const RENTAL_JOB_TYPES = ["DELIVERY", "TO_STORAGE", "FROM_STORAGE", "PICKUP"] as const;
type RentalJobType = (typeof RENTAL_JOB_TYPES)[number];
const OPEN_JOB = ["SCHEDULED", "EN_ROUTE"] as const;

/** Which trips make sense for a rental right now. */
export function jobTypesFor(r: { status: RentalStatus; location: RentalLocation }): RentalJobType[] {
  if (r.status === "RESERVED") return ["DELIVERY"];
  if (r.status !== "ACTIVE") return [];
  if (r.location === "STORAGE") return ["FROM_STORAGE", "PICKUP"];
  return ["TO_STORAGE", "PICKUP"];
}

// ---------------------------------------------------------------- settings ---

export type ScheduleSettings = {
  windowMinutes: number;
  workDays: number[];
  dayStart: string;
  dayEnd: string;
  jobMinutes: Record<string, number>;
};

export async function getScheduleSettings(session: Session): Promise<ScheduleSettings> {
  return withUser(session.userId, async (db) => {
    const c = await db.company.findUniqueOrThrow({
      where: { id: session.company.id },
      select: {
        scheduleWindowMinutes: true,
        scheduleWorkDays: true,
        scheduleDayStart: true,
        scheduleDayEnd: true,
        scheduleJobMinutes: true,
      },
    });
    return {
      windowMinutes: c.scheduleWindowMinutes,
      workDays: c.scheduleWorkDays,
      dayStart: c.scheduleDayStart,
      dayEnd: c.scheduleDayEnd,
      jobMinutes: (c.scheduleJobMinutes ?? {}) as Record<string, number>,
    };
  });
}

const timeField = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 09:30.");
const minutesField = (label: string) =>
  z.coerce.number({ error: `Enter ${label}.` }).int().min(5, `${label} must be at least 5 minutes.`).max(600);

export const settingsSchema = z
  .object({
    windowMinutes: z.coerce.number().int().min(0).max(240),
    workDays: z.array(z.coerce.number().int().min(0).max(6)).min(1, "Choose at least one working day."),
    dayStart: timeField,
    dayEnd: timeField,
    DELIVERY: minutesField("delivery time"),
    TO_STORAGE: minutesField("to-storage time"),
    FROM_STORAGE: minutesField("from-storage time"),
    PICKUP: minutesField("pickup time"),
  })
  .refine((v) => v.dayStart < v.dayEnd, { message: "The day must end after it starts.", path: ["dayEnd"] });

export async function saveScheduleSettings(session: Session, input: z.infer<typeof settingsSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const before = await db.company.findUniqueOrThrow({ where: { id: session.company.id } });
    const jobMinutes = {
      ...((before.scheduleJobMinutes ?? {}) as Record<string, number>),
      DELIVERY: input.DELIVERY,
      TO_STORAGE: input.TO_STORAGE,
      FROM_STORAGE: input.FROM_STORAGE,
      PICKUP: input.PICKUP,
    };
    await db.company.update({
      where: { id: session.company.id },
      data: {
        scheduleWindowMinutes: input.windowMinutes,
        scheduleWorkDays: [...new Set(input.workDays)].sort(),
        scheduleDayStart: input.dayStart,
        scheduleDayEnd: input.dayEnd,
        scheduleJobMinutes: jobMinutes,
      },
    });
    await audit(db, session, { action: "update", entityType: "ScheduleSettings", entityId: session.company.id, after: { ...input, jobMinutes } });
  });
}

// ------------------------------------------------------------- scheduling ---

export const scheduleSchema = z.object({
  type: z.enum(RENTAL_JOB_TYPES),
  date: z.iso.date("Choose a date."),
  plannedTime: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .pipe(timeField.nullable()),
  durationMinutes: z.coerce.number().int().min(5).max(600).optional(),
  deliverTo: z.enum(["NEW_ADDRESS", "SITE", ""]).optional().transform((v) => v || null),
  yardId: z.string().trim().optional().transform((v) => v || null),
  notes: optionalText(1000),
});

async function companyYard(db: Db, session: Session, yardId: string | null) {
  if (yardId) {
    const y = await db.location.findFirst({ where: { id: yardId, companyId: session.company.id, archivedAt: null } });
    if (!y) throw new Error("That yard doesn't belong to this company.");
    return y.id;
  }
  const first = await db.location.findFirst({ where: { companyId: session.company.id, archivedAt: null }, orderBy: { name: "asc" } });
  return first?.id ?? null;
}

export async function scheduleJob(session: Session, rentalId: string, input: z.infer<typeof scheduleSchema>) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const r = await db.rental.findFirst({
      where: { id: rentalId, companyId: session.company.id },
      include: { container: true, project: true },
    });
    if (!r) throw new Error("Rental not found.");
    if (!jobTypesFor(r).includes(input.type)) {
      throw new Error("That trip doesn't fit where this box is right now.");
    }
    const already = await db.job.findFirst({
      where: { rentalId, status: { in: [...OPEN_JOB] }, archivedAt: null },
    });
    if (already) throw new Error("This box already has a trip scheduled. Reschedule or cancel that one first.");
    if (input.type === "FROM_STORAGE" && (input.deliverTo ?? "NEW_ADDRESS") === "NEW_ADDRESS" && !r.project.newAddressLine1) {
      throw new Error("This job site has no new address yet. Add it on the job site first.");
    }

    const company = await db.company.findUniqueOrThrow({
      where: { id: session.company.id },
      select: { scheduleWindowMinutes: true, scheduleJobMinutes: true },
    });
    const jobMinutes = (company.scheduleJobMinutes ?? {}) as Record<string, number>;
    const yardId = await companyYard(db, session, input.yardId);
    const date = new Date(`${input.date}T00:00:00Z`);
    const last = await db.job.aggregate({
      where: { companyId: session.company.id, scheduledDate: date, archivedAt: null },
      _max: { stopOrder: true },
    });

    const job = await db.job.create({
      data: {
        companyId: r.companyId,
        type: input.type as JobType,
        rentalId,
        projectId: r.projectId,
        containerId: r.containerId,
        scheduledDate: date,
        plannedTime: input.plannedTime,
        windowMinutes: company.scheduleWindowMinutes,
        durationMinutes: input.durationMinutes ?? jobMinutes[input.type] ?? 60,
        stopOrder: (last._max.stopOrder ?? 0) + 1,
        deliverTo: input.type === "FROM_STORAGE" ? ((input.deliverTo as RentalLocation | null) ?? "NEW_ADDRESS") : null,
        fromLocationId: input.type === "DELIVERY" ? (r.container.currentLocationId ?? yardId) : input.type === "FROM_STORAGE" ? r.storageLocationId : null,
        toLocationId: input.type === "PICKUP" || input.type === "TO_STORAGE" ? yardId : null,
        notes: input.notes,
      },
    });
    await audit(db, session, { action: "create", entityType: "Job", entityId: job.id, after: job });
    return job;
  });
}

export const rescheduleSchema = z.object({
  date: z.iso.date("Choose a date."),
  plannedTime: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .pipe(timeField.nullable()),
  durationMinutes: z.coerce.number().int().min(5).max(600),
  notes: optionalText(1000),
});

async function loadOpenJob(db: Db, session: Session, jobId: string) {
  const job = await db.job.findFirst({
    where: { id: jobId, companyId: session.company.id, status: { in: [...OPEN_JOB] }, archivedAt: null },
  });
  if (!job) throw new Error("Trip not found, or it's already completed or cancelled.");
  return job;
}

export async function rescheduleJob(session: Session, jobId: string, input: z.infer<typeof rescheduleSchema>) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const before = await loadOpenJob(db, session, jobId);
    const date = new Date(`${input.date}T00:00:00Z`);
    const movingDay = before.scheduledDate.getTime() !== date.getTime();
    let stopOrder = before.stopOrder;
    if (movingDay) {
      const last = await db.job.aggregate({
        where: { companyId: session.company.id, scheduledDate: date, archivedAt: null },
        _max: { stopOrder: true },
      });
      stopOrder = (last._max.stopOrder ?? 0) + 1;
    }
    const after = await db.job.update({
      where: { id: jobId },
      data: {
        scheduledDate: date,
        plannedTime: input.plannedTime,
        durationMinutes: input.durationMinutes,
        notes: input.notes,
        stopOrder,
        status: "SCHEDULED",
        onMyWayAt: null,
      },
    });
    await audit(db, session, { action: "update", entityType: "Job", entityId: jobId, before, after });
  });
}

export async function cancelJob(session: Session, jobId: string) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const before = await loadOpenJob(db, session, jobId);
    await db.job.update({ where: { id: jobId }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    await audit(db, session, { action: "update", entityType: "Job", entityId: jobId, before, after: { status: "CANCELLED" } });
    return before.rentalId;
  });
}

/** Move a stop earlier or later in the day's route. */
export async function moveStop(session: Session, jobId: string, direction: "up" | "down") {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const job = await db.job.findFirst({ where: { id: jobId, companyId: session.company.id } });
    if (!job) throw new Error("Trip not found.");
    const day = await db.job.findMany({
      where: { companyId: session.company.id, scheduledDate: job.scheduledDate, archivedAt: null, status: { not: "CANCELLED" } },
      orderBy: [{ stopOrder: "asc" }, { plannedTime: "asc" }, { createdAt: "asc" }],
      select: { id: true },
    });
    const i = day.findIndex((d) => d.id === jobId);
    const j = direction === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= day.length) return;
    [day[i], day[j]] = [day[j], day[i]];
    for (const [n, d] of day.entries()) {
      await db.job.update({ where: { id: d.id }, data: { stopOrder: n + 1 } });
    }
  });
}

/** Driver: "On my way" (the 30-minute customer reminder will hook in here). */
export async function markOnMyWay(session: Session, jobId: string) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const job = await loadOpenJob(db, session, jobId);
    await db.job.update({ where: { id: jobId }, data: { status: "EN_ROUTE", onMyWayAt: new Date() } });
    return job.rentalId;
  });
}

export const completeSchema = z.object({
  cleanliness: z
    .enum(["CLEAN", "NEEDS_SWEEP", "NEEDS_WASH", ""])
    .optional()
    .transform((v) => v || null),
  note: optionalText(1000),
});

/** Driver/office: the trip happened. Moves the box and closes the job. */
export async function completeJob(session: Session, jobId: string, input: z.infer<typeof completeSchema>) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const job = await loadOpenJob(db, session, jobId);
    if (!job.rentalId) throw new Error("This trip isn't linked to a rental.");
    const move = {
      date: todayIn(session.company.timeZone),
      cleanliness: input.cleanliness,
      note: input.note ?? job.notes,
      yardId: job.toLocationId ?? undefined,
      to: job.deliverTo === "SITE" ? ("SITE" as const) : ("NEW_ADDRESS" as const),
    };
    const opts = { jobId };
    switch (job.type) {
      case "DELIVERY":
        await markDeliveredTx(db, session, job.rentalId, move, opts);
        break;
      case "TO_STORAGE":
        await moveToStorageTx(db, session, job.rentalId, move, opts);
        break;
      case "FROM_STORAGE":
        await deliverFromStorageTx(db, session, job.rentalId, move, opts);
        break;
      case "PICKUP":
        await endRentalTx(db, session, job.rentalId, move, opts);
        break;
      default:
        throw new Error("This kind of trip can't be completed here yet.");
    }
    await db.job.update({
      where: { id: jobId },
      data: { status: "COMPLETED", completedAt: new Date(), completedByUserId: session.userId },
    });
    return job.rentalId;
  });
}

// ------------------------------------------------------------------ reads ---

const jobInclude = {
  container: { select: { id: true, unitNumber: true } },
  fromLocation: { select: { name: true, addressLine1: true, city: true, state: true, postalCode: true } },
  toLocation: { select: { name: true, addressLine1: true, city: true, state: true, postalCode: true } },
  rental: {
    select: {
      id: true,
      status: true,
      location: true,
      doorFacing: true,
      placementNotes: true,
      storageLocation: { select: { name: true, addressLine1: true, city: true, state: true, postalCode: true } },
    },
  },
  project: {
    select: {
      id: true,
      name: true,
      siteAddressLine1: true,
      siteAddressLine2: true,
      siteCity: true,
      siteState: true,
      sitePostalCode: true,
      newAddressLine1: true,
      newAddressLine2: true,
      newCity: true,
      newState: true,
      newPostalCode: true,
      accessCode: true,
      placementInstructions: true,
      siteContactName: true,
      siteContactPhone: true,
      doorFacing: true,
      customer: { select: { id: true, displayName: true, phone: true } },
    },
  },
} satisfies Prisma.JobInclude;

export async function listDay(session: Session, dateIso: string) {
  const date = new Date(`${dateIso}T00:00:00Z`);
  return withUser(session.userId, (db) =>
    db.job.findMany({
      where: { companyId: session.company.id, scheduledDate: date, archivedAt: null, status: { not: "CANCELLED" } },
      orderBy: [{ stopOrder: "asc" }, { plannedTime: "asc" }, { createdAt: "asc" }],
      include: jobInclude,
    }),
  );
}
export type DayJob = Awaited<ReturnType<typeof listDay>>[number];

/** Number of open trips per day, for the week strip. */
export async function countByDay(session: Session, fromIso: string, toIso: string) {
  return withUser(session.userId, async (db) => {
    const groups = await db.job.groupBy({
      by: ["scheduledDate"],
      where: {
        companyId: session.company.id,
        archivedAt: null,
        status: { not: "CANCELLED" },
        scheduledDate: { gte: new Date(`${fromIso}T00:00:00Z`), lte: new Date(`${toIso}T00:00:00Z`) },
      },
      _count: { _all: true },
    });
    return Object.fromEntries(groups.map((g) => [g.scheduledDate.toISOString().slice(0, 10), g._count._all]));
  });
}

export async function listRentalJobs(session: Session, rentalId: string) {
  return withUser(session.userId, (db) =>
    db.job.findMany({
      where: { rentalId, companyId: session.company.id, archivedAt: null },
      orderBy: [{ scheduledDate: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        type: true,
        status: true,
        scheduledDate: true,
        plannedTime: true,
        windowMinutes: true,
        durationMinutes: true,
        deliverTo: true,
        notes: true,
        completedAt: true,
      },
    }),
  );
}

/** Upcoming open trips (for the dashboard). */
export async function countUpcoming(session: Session) {
  const today = todayIn(session.company.timeZone);
  return withUser(session.userId, async (db) => {
    const todayCount = await db.job.count({
      where: { companyId: session.company.id, archivedAt: null, status: { in: [...OPEN_JOB] }, scheduledDate: new Date(`${today}T00:00:00Z`) },
    });
    const overdue = await db.job.count({
      where: { companyId: session.company.id, archivedAt: null, status: { in: [...OPEN_JOB] }, scheduledDate: { lt: new Date(`${today}T00:00:00Z`) } },
    });
    return { today: todayCount, overdue };
  });
}
