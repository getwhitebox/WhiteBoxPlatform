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
import { deliverFromStorageTx, endRentalTx, markDeliveredTx, moveToStorageTx, dateIn, todayIn } from "@/server/rentals";
import type { JobType, Prisma, RentalLocation, RentalStatus } from "@/generated/prisma/client";
import { checkBlocks, fitsInBlocks, formatBlocks, parseBlocks, parseWeek, sortBlocks, type Block, type WeekHours } from "@/lib/hours";
import { WEEKDAY_LABELS, formatTime } from "@/lib/labels";
import { parseJobPhotos, saveJobPhotosTx } from "@/server/job-photos";
import { chargeFirstInvoice, chargeTripFee, removeUnpaidCharges, settleFinalRent } from "@/server/billing";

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
  hours: WeekHours;
  jobMinutes: Record<string, number>;
};

export async function getScheduleSettings(session: Session): Promise<ScheduleSettings> {
  return withUser(session.userId, async (db) => {
    const c = await db.company.findUniqueOrThrow({
      where: { id: session.company.id },
      select: { scheduleWindowMinutes: true, scheduleHours: true, scheduleJobMinutes: true },
    });
    return {
      windowMinutes: c.scheduleWindowMinutes,
      hours: parseWeek(c.scheduleHours),
      jobMinutes: (c.scheduleJobMinutes ?? {}) as Record<string, number>,
    };
  });
}

const timeField = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 09:30.");
const minutesField = (label: string) =>
  z.coerce.number({ error: `Enter ${label}.` }).int().min(5, `${label} must be at least 5 minutes.`).max(600);

/** Hours arrive from the form as JSON text: {"1": [["08:00","12:00"], ...], ...} */
const weekHoursField = z.string().transform((text, ctx) => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    ctx.addIssue({ code: "custom", message: "Working hours couldn't be read." });
    return z.NEVER;
  }
  const week = parseWeek(raw);
  for (const [day, blocks] of Object.entries(week)) {
    const problem = checkBlocks(blocks);
    if (problem) {
      ctx.addIssue({ code: "custom", message: `${WEEKDAY_LABELS[Number(day)]}: ${problem}` });
      return z.NEVER;
    }
  }
  if (Object.keys(week).length === 0) {
    ctx.addIssue({ code: "custom", message: "Add working hours for at least one day." });
    return z.NEVER;
  }
  return week;
});

export const settingsSchema = z.object({
  windowMinutes: z.coerce.number().int().min(0).max(240),
  hours: weekHoursField,
  DELIVERY: minutesField("delivery time"),
  TO_STORAGE: minutesField("to-storage time"),
  FROM_STORAGE: minutesField("from-storage time"),
  PICKUP: minutesField("pickup time"),
});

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
      data: { scheduleWindowMinutes: input.windowMinutes, scheduleHours: input.hours, scheduleJobMinutes: jobMinutes },
    });
    await audit(db, session, { action: "update", entityType: "ScheduleSettings", entityId: session.company.id, after: { ...input, jobMinutes } });
  });
}

// ------------------------------------------------------------- day hours ---

export type DayHours = { blocks: Block[]; changed: boolean; note: string | null };

/** Working hours for one date: a one-off change if there is one, else the usual weekday hours. */
export async function getDayHoursTx(db: Db, session: Session, dateIso: string): Promise<DayHours> {
  const override = await db.scheduleOverride.findFirst({
    where: { companyId: session.company.id, date: new Date(`${dateIso}T00:00:00Z`) },
  });
  if (override) return { blocks: sortBlocks(parseBlocks(override.blocks)), changed: true, note: override.note };
  const c = await db.company.findUniqueOrThrow({ where: { id: session.company.id }, select: { scheduleHours: true } });
  const weekday = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
  return { blocks: parseWeek(c.scheduleHours)[String(weekday)] ?? [], changed: false, note: null };
}

export async function getDayHours(session: Session, dateIso: string) {
  return withUser(session.userId, (db) => getDayHoursTx(db, session, dateIso));
}

const blocksField = z.string().transform((text, ctx) => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    ctx.addIssue({ code: "custom", message: "Hours couldn't be read." });
    return z.NEVER;
  }
  const blocks = sortBlocks(parseBlocks(raw));
  const problem = checkBlocks(blocks);
  if (problem) {
    ctx.addIssue({ code: "custom", message: problem });
    return z.NEVER;
  }
  return blocks;
});

export const dayHoursSchema = z.object({
  date: z.iso.date(),
  mode: z.enum(["custom", "closed", "usual"]),
  blocks: blocksField.optional(),
  note: optionalText(200),
});

/** Change (or reset) the hours for one specific day. */
export async function setDayHours(session: Session, input: z.infer<typeof dayHoursSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const date = new Date(`${input.date}T00:00:00Z`);
    if (input.mode === "usual") {
      await db.scheduleOverride.deleteMany({ where: { companyId: session.company.id, date } });
    } else {
      const blocks = input.mode === "closed" ? [] : (input.blocks ?? []);
      if (input.mode === "custom" && blocks.length === 0) throw new Error("Add at least one time block, or choose Closed.");
      await db.scheduleOverride.upsert({
        where: { companyId_date: { companyId: session.company.id, date } },
        update: { blocks, note: input.note },
        create: { companyId: session.company.id, date, blocks, note: input.note },
      });
    }
    await audit(db, session, { action: "update", entityType: "ScheduleDayHours", after: input });
  });
}

/** A friendly warning if a planned trip falls outside the day's hours. */
async function hoursWarning(db: Db, session: Session, dateIso: string, plannedTime: string | null, minutes: number) {
  const day = await getDayHoursTx(db, session, dateIso);
  if (day.blocks.length === 0) return "Note: that day is set as not working.";
  if (plannedTime && !fitsInBlocks(day.blocks, plannedTime, minutes)) {
    return `Note: ${formatTime(plannedTime)} for ${minutes} min is outside that day's hours (${formatBlocks(day.blocks)}).`;
  }
  return null;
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
  const first = await db.location.findFirst({ where: { companyId: session.company.id, archivedAt: null }, orderBy: [{ currentContainers: { _count: "desc" } }, { name: "asc" }] });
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

    // Billing: delivery → first invoice (delivery + first period); trip from
    // our yard → redelivery fee; pickup → pickup fee.
    const today = todayIn(session.company.timeZone);
    if (input.type === "DELIVERY") {
      await chargeFirstInvoice(db, session.company.id, rentalId, input.date, today, { jobId: job.id, userId: session.userId });
    } else {
      await chargeTripFee(db, session.company.id, job, today, session.userId);
      // Pickup: the last period is charged in thirds (or credited if paid).
      if (input.type === "PICKUP") await settleFinalRent(db, session.company.id, rentalId);
    }

    const warning = await hoursWarning(db, session, input.date, input.plannedTime, job.durationMinutes);
    return { job, warning };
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
    // Charges for this trip that nobody has paid yet are now due on the new day.
    if (movingDay) {
      const today = todayIn(session.company.timeZone);
      await db.invoice.updateMany({
        where: { companyId: session.company.id, status: "OPEN", paidCents: 0, paymentPendingAt: null, lines: { some: { jobId, voidedAt: null } } },
        data: { dueDate: input.date < today ? new Date(`${today}T00:00:00Z`) : date },
      });
      if (before.type === "PICKUP" && before.rentalId) await settleFinalRent(db, session.company.id, before.rentalId);
    }
    return hoursWarning(db, session, input.date, input.plannedTime, input.durationMinutes);
  });
}

export async function cancelJob(session: Session, jobId: string) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const before = await loadOpenJob(db, session, jobId);
    await db.job.update({ where: { id: jobId }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    // The trip's own fee (redelivery / pickup) comes off unpaid invoices.
    await removeUnpaidCharges(db, session.company.id, { jobId, kinds: ["REDELIVERY", "PICKUP"] });
    // No pickup any more: the last period goes back to full price.
    if (before.type === "PICKUP" && before.rentalId) await settleFinalRent(db, session.company.id, before.rentalId);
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
    if (job.status === "EN_ROUTE") return { rentalId: job.rentalId, firstTap: false };
    await db.job.update({ where: { id: jobId }, data: { status: "EN_ROUTE", onMyWayAt: new Date() } });
    return { rentalId: job.rentalId, firstTap: true };
  });
}

export const completeSchema = z.object({
  cleanliness: z
    .enum(["CLEAN", "NEEDS_SWEEP", "NEEDS_WASH", ""])
    .optional()
    .transform((v) => v || null),
  note: optionalText(1000),
});

export const insideCheckSchema = z
  .object({
    method: z.enum(["LOOKED_INSIDE", "CUSTOMER_CONFIRMED"], "Choose how you checked."),
    confirmedBy: optionalText(120),
  })
  .refine((v) => v.method === "LOOKED_INSIDE" || v.confirmedBy, { path: ["confirmedBy"], message: "Enter the name of the person who checked." });

/** Safety: record that no person or animal is inside the box. */
export async function recordInsideCheck(session: Session, jobId: string, input: z.infer<typeof insideCheckSchema>) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const job = await loadOpenJob(db, session, jobId);
    if (job.type === "DELIVERY" && input.method !== "LOOKED_INSIDE") throw new Error("This box is empty, so look inside it yourself.");
    await db.insideCheck.create({
      data: {
        companyId: session.company.id,
        jobId,
        method: input.method,
        confirmedBy: input.method === "CUSTOMER_CONFIRMED" ? input.confirmedBy : null,
        checkedByUserId: session.userId,
      },
    });
    return job.rentalId;
  });
}

/** A check only counts on the day it was made (a rescheduled trip needs a new one). */
export const checkedToday = (check: { createdAt: Date } | undefined | null, timeZone: string) =>
  Boolean(check && dateIn(timeZone, check.createdAt) === todayIn(timeZone));

/** Driver/office: the trip happened. Moves the box and closes the job. */
export async function completeJob(
  session: Session,
  jobId: string,
  input: z.infer<typeof completeSchema>,
  rawPhotos: FormDataEntryValue[] = [],
) {
  requirePermission(canReportIssues(session));
  const photos = parseJobPhotos(rawPhotos, session.company.id, jobId);
  return withUser(session.userId, async (db) => {
    const job = await loadOpenJob(db, session, jobId);
    if (!job.rentalId) throw new Error("This trip isn't linked to a rental.");
    const check = await db.insideCheck.findFirst({ where: { jobId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (!checkedToday(check, session.company.timeZone)) throw new Error("Do the inside check first: make sure no person or animal is in the box.");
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
    await saveJobPhotosTx(db, session, job, photos);
    return job.rentalId;
  });
}

// ------------------------------------------------------------------ reads ---

const jobInclude = {
  insideChecks: {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { method: true, confirmedBy: true, createdAt: true, checkedBy: { select: { fullName: true, email: true } } },
  },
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
      customer: { select: { id: true, displayName: true, phone: true, email: true } },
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
    const late = await db.job.aggregate({
      where: { companyId: session.company.id, archivedAt: null, status: { in: [...OPEN_JOB] }, scheduledDate: { lt: new Date(`${today}T00:00:00Z`) } },
      _count: { _all: true },
      _min: { scheduledDate: true },
    });
    return { today: todayCount, overdue: late._count._all, oldestOverdue: late._min.scheduledDate?.toISOString().slice(0, 10) ?? null };
  });
}

/** The next 90 days: which are closed, how many trips they have, and the next working day. */
export async function getComingDays(session: Session) {
  const today = todayIn(session.company.timeZone);
  const dates = Array.from({ length: 90 }, (_, i) => new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  const [settings, changed, trips] = await Promise.all([getScheduleSettings(session), listOverrides(session, today, dates[89]), countByDay(session, today, dates[89])]);
  const days = Object.fromEntries(
    dates.map((d) => [d, { closed: (changed[d] ?? settings.hours[String(new Date(`${d}T00:00:00Z`).getUTCDay())] ?? []).length === 0, trips: trips[d] ?? 0 }]),
  );
  return { days, nextWorkDay: dates.slice(1).find((d) => !days[d].closed) ?? today };
}

/** One-off hour changes between two dates (for the week strip). */
export async function listOverrides(session: Session, fromIso: string, toIso: string) {
  return withUser(session.userId, async (db) => {
    const rows = await db.scheduleOverride.findMany({
      where: {
        companyId: session.company.id,
        date: { gte: new Date(`${fromIso}T00:00:00Z`), lte: new Date(`${toIso}T00:00:00Z`) },
      },
      select: { date: true, blocks: true },
    });
    return Object.fromEntries(rows.map((r) => [r.date.toISOString().slice(0, 10), sortBlocks(parseBlocks(r.blocks))]));
  });
}
