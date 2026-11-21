// =============================================================================
// Containers: inventory, permanent history, condition reports, inspections
// and maintenance. Every change writes to the add-only container history.
// =============================================================================
import "server-only";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { optionalDate, optionalText, optionalUuid, requiredText } from "@/server/forms";
import { canEditContainers, canReportIssues, requirePermission } from "@/server/permissions";
import type { ContainerEventType, ContainerStatus, Prisma } from "@/generated/prisma/client";

// Statuses that are set by rentals and scheduled jobs, not by hand.
const RENTAL_STATUSES: ContainerStatus[] = ["RESERVED", "IN_TRANSIT", "ON_RENT", "IN_STORAGE"];
/** Statuses that can be chosen by hand on the container page. */
export const MANUAL_STATUSES = ["AVAILABLE", "MAINTENANCE", "RETIRED"] as const;

// ----------------------------------------------------------------- helpers ---

async function loadContainer(db: Db, session: Session, id: string) {
  const c = await db.container.findFirst({ where: { id, companyId: session.company.id } });
  if (!c) throw new Error("Container not found.");
  return c;
}

/** Adds one entry to the container's permanent history. */
async function recordEvent(
  db: Db,
  session: Session,
  container: { id: string; companyId: string },
  event: {
    type: ContainerEventType;
    notes?: string | null;
    fromStatus?: ContainerStatus | null;
    toStatus?: ContainerStatus | null;
    toLocationId?: string | null;
    projectId?: string | null;
    maintenanceRecordId?: string;
    containerIssueId?: string;
    details?: Prisma.InputJsonValue;
  },
) {
  await db.containerEvent.create({
    data: {
      companyId: container.companyId,
      containerId: container.id,
      occurredAt: new Date(),
      recordedByUserId: session.userId,
      ...event,
    },
  });
}

const dollarsToCents = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/[$,\s]/g, "") : ""))
  .refine((v) => v === "" || /^\d+(\.\d{1,2})?$/.test(v), "Enter an amount like 125 or 125.50")
  .transform((v) => (v === "" ? null : Math.round(Number(v) * 100)));

// ------------------------------------------------------------------ reads ---

export async function listContainers(
  session: Session,
  filters: { q?: string; status?: string; attention?: boolean },
) {
  const q = filters.q?.trim();
  const where: Prisma.ContainerWhereInput = {
    companyId: session.company.id,
    archivedAt: null,
    ...(filters.status ? { status: filters.status as ContainerStatus } : { status: { not: "RETIRED" } }),
    ...(filters.attention ? { issues: { some: { status: "OPEN" } } } : {}),
    ...(q
      ? {
          OR: [
            { unitNumber: { contains: q, mode: "insensitive" } },
            { serialNumber: { contains: q, mode: "insensitive" } },
            { currentProject: { name: { contains: q, mode: "insensitive" } } },
            { currentProject: { customer: { displayName: { contains: q, mode: "insensitive" } } } },
          ],
        }
      : {}),
  };

  return withUser(session.userId, (db) =>
    db.container.findMany({
      where,
      orderBy: { unitNumber: "asc" },
      select: {
        id: true,
        unitNumber: true,
        status: true,
        condition: true,
        containerType: { select: { name: true } },
        currentLocation: { select: { name: true } },
        currentProject: { select: { id: true, name: true, customer: { select: { displayName: true } } } },
        _count: { select: { issues: { where: { status: "OPEN" } } } },
      },
    }),
  );
}

export async function getContainer(session: Session, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return withUser(session.userId, async (db) => {
    const container = await db.container.findFirst({
      where: { id, companyId: session.company.id },
      include: {
        containerType: true,
        homeLocation: { select: { id: true, name: true } },
        currentLocation: { select: { id: true, name: true } },
        currentProject: { select: { id: true, name: true, customer: { select: { id: true, displayName: true } } } },
        rentals: {
          where: { status: { in: ["RESERVED", "ACTIVE"] } },
          select: { id: true, status: true, location: true, project: { select: { name: true, customer: { select: { displayName: true } } } } },
        },
      },
    });
    if (!container) return null;

    const issues = await db.containerIssue.findMany({
      where: { containerId: id },
      orderBy: [{ status: "asc" }, { reportedAt: "desc" }],
      include: {
        photos: { where: { archivedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, storagePath: true } },
        reportedBy: { select: { fullName: true, email: true } },
        resolvedBy: { select: { fullName: true, email: true } },
        project: { select: { id: true, name: true, customer: { select: { displayName: true } } } },
      },
    });
    const maintenance = await db.maintenanceRecord.findMany({
      where: { containerId: id, archivedAt: null },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
    const events = await db.containerEvent.findMany({
      where: { containerId: id },
      orderBy: { occurredAt: "desc" },
      take: 300,
      include: {
        recordedBy: { select: { fullName: true, email: true } },
        toLocation: { select: { name: true } },
        project: { select: { id: true, name: true } },
      },
    });
    return { container, issues, maintenance, events };
  });
}

/** Unit number → container id, for quick lookup ("WB017"). */
export async function findContainerIdByUnit(session: Session, unit: string) {
  return withUser(session.userId, async (db) => {
    const c = await db.container.findFirst({
      where: { companyId: session.company.id, unitNumber: { equals: unit.trim(), mode: "insensitive" } },
      select: { id: true },
    });
    return c?.id ?? null;
  });
}

export async function getContainerFormOptions(session: Session) {
  return withUser(session.userId, async (db) => {
    const types = await db.containerType.findMany({
      where: { companyId: session.company.id, archivedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    const yards = await db.location.findMany({
      where: { companyId: session.company.id, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    const last = await db.container.findMany({
      where: { companyId: session.company.id },
      select: { unitNumber: true },
    });
    const prefix = await db.company.findUniqueOrThrow({
      where: { id: session.company.id },
      select: { unitPrefix: true },
    });
    const maxN = last.reduce((m, c) => {
      const n = Number(c.unitNumber.replace(prefix.unitPrefix, ""));
      return Number.isFinite(n) && n > m ? n : m;
    }, 0);
    const nextUnitNumber = `${prefix.unitPrefix}${String(maxN + 1).padStart(3, "0")}`;
    return { types, yards, nextUnitNumber };
  });
}

/** Counts for the dashboard's "needs attention" panel. */
export async function getAttentionCounts(session: Session) {
  return withUser(session.userId, async (db) => {
    const openIssues = await db.containerIssue.count({ where: { companyId: session.company.id, status: "OPEN" } });
    const boxesWithIssues = await db.container.count({
      where: { companyId: session.company.id, issues: { some: { status: "OPEN" } } },
    });
    const inMaintenance = await db.container.count({
      where: { companyId: session.company.id, status: "MAINTENANCE", archivedAt: null },
    });
    return { openIssues, boxesWithIssues, inMaintenance };
  });
}

// --------------------------------------------------------- status & details ---

export const statusChangeSchema = z.object({
  toStatus: z.enum(MANUAL_STATUSES),
  note: requiredText("Reason", 1000),
});

export async function changeStatus(session: Session, id: string, input: z.infer<typeof statusChangeSchema>) {
  requirePermission(canEditContainers(session));
  return withUser(session.userId, async (db) => {
    const c = await loadContainer(db, session, id);
    if (RENTAL_STATUSES.includes(c.status)) {
      throw new Error("This box is on a rental. Its status changes through rentals and scheduled jobs.");
    }
    if (c.status === input.toStatus) throw new Error("The box already has that status.");
    await db.container.update({ where: { id }, data: { status: input.toStatus } });
    await recordEvent(db, session, c, {
      type: input.toStatus === "RETIRED" ? "RETIRED" : "STATUS_CHANGED",
      fromStatus: c.status,
      toStatus: input.toStatus,
      notes: input.note,
    });
  });
}

export const detailsSchema = z.object({
  containerTypeId: z.uuid("Choose a container type."),
  homeLocationId: optionalUuid,
  condition: z.enum(["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"]),
  serialNumber: optionalText(100),
  acquiredOn: optionalDate,
  acquisitionCost: dollarsToCents,
  notes: optionalText(5000),
});

async function checkTypeAndYard(db: Db, session: Session, typeId: string, yardId: string | null) {
  const t = await db.containerType.count({ where: { id: typeId, companyId: session.company.id } });
  if (!t) throw new Error("That container type doesn't belong to this company.");
  if (yardId) {
    const y = await db.location.count({ where: { id: yardId, companyId: session.company.id } });
    if (!y) throw new Error("That yard doesn't belong to this company.");
  }
}

export async function updateDetails(session: Session, id: string, input: z.infer<typeof detailsSchema>) {
  requirePermission(canEditContainers(session));
  return withUser(session.userId, async (db) => {
    const before = await loadContainer(db, session, id);
    await checkTypeAndYard(db, session, input.containerTypeId, input.homeLocationId);
    const { acquisitionCost, ...rest } = input;
    const after = await db.container.update({
      where: { id },
      data: { ...rest, acquisitionCostCents: acquisitionCost },
    });
    if (before.condition !== after.condition) {
      await recordEvent(db, session, after, {
        type: "CONDITION_CHANGED",
        details: { from: before.condition, to: after.condition },
      });
    }
    await audit(db, session, { action: "update", entityType: "Container", entityId: id, before, after });
  });
}

export const newContainerSchema = detailsSchema.extend({
  unitNumber: requiredText("Unit number", 20).transform((v) => v.toUpperCase()),
});

export async function addContainer(session: Session, input: z.infer<typeof newContainerSchema>) {
  requirePermission(canEditContainers(session));
  return withUser(session.userId, async (db) => {
    await checkTypeAndYard(db, session, input.containerTypeId, input.homeLocationId);
    const exists = await db.container.count({
      where: { companyId: session.company.id, unitNumber: { equals: input.unitNumber, mode: "insensitive" } },
    });
    if (exists) throw new Error(`${input.unitNumber} already exists.`);
    const { acquisitionCost, ...rest } = input;
    const c = await db.container.create({
      data: {
        ...rest,
        acquisitionCostCents: acquisitionCost,
        companyId: session.company.id,
        status: "AVAILABLE",
        currentLocationId: input.homeLocationId,
      },
    });
    await recordEvent(db, session, c, {
      type: "ADDED_TO_FLEET",
      toStatus: "AVAILABLE",
      toLocationId: input.homeLocationId,
    });
    await audit(db, session, { action: "create", entityType: "Container", entityId: c.id, after: c });
    return c;
  });
}

// --------------------------------------------------------- condition reports ---

export const issueSchema = z.object({
  type: z.enum(["STAIN", "DIRTY", "DENT", "RUST", "DOOR_LOCK", "LEAK", "ODOR", "OTHER"]),
  severity: z.enum(["COSMETIC", "NEEDS_CLEANING", "NEEDS_REPAIR", "OUT_OF_SERVICE"]),
  surface: z
    .enum(["FLOOR", "LEFT_WALL", "RIGHT_WALL", "BACK_WALL", "CEILING", "DOORS", "EXTERIOR", ""])
    .optional()
    .transform((v) => v || null),
  zone: z.enum(["DOOR_END", "MIDDLE", "BACK_END", ""]).optional().transform((v) => v || null),
  side: z.enum(["LEFT", "CENTER", "RIGHT", ""]).optional().transform((v) => v || null),
  approxSize: optionalText(100),
  description: optionalText(2000),
});

// --------------------------------------------------------------- photos ---

const MAX_PHOTOS = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/**
 * Checks the photo values sent by the form ("path|size"). Paths must be in
 * this company's folder for this container, as created by the photo picker.
 */
export function parsePhotos(raw: FormDataEntryValue[], companyId: string, containerId: string) {
  const pattern = new RegExp(
    `^${companyId}/${containerId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg$`,
  );
  const photos = raw
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .map((v) => {
      const [path, size] = v.split("|");
      return { path, size: Number(size) };
    });
  if (photos.length > MAX_PHOTOS) throw new Error(`Up to ${MAX_PHOTOS} photos per report.`);
  for (const p of photos) {
    if (!pattern.test(p.path) || !Number.isInteger(p.size) || p.size <= 0 || p.size > MAX_PHOTO_BYTES) {
      throw new Error("A photo couldn't be attached. Please try adding it again.");
    }
  }
  return photos;
}

async function savePhotos(
  db: Db,
  session: Session,
  issue: { id: string; companyId: string },
  photos: { path: string; size: number }[],
) {
  if (photos.length === 0) return;
  await db.containerIssuePhoto.createMany({
    data: photos.map((p) => ({
      companyId: issue.companyId,
      issueId: issue.id,
      storagePath: p.path,
      contentType: "image/jpeg",
      sizeBytes: p.size,
      uploadedByUserId: session.userId,
    })),
    skipDuplicates: true,
  });
}

/** Add more photos to an existing (open or closed) issue. */
export async function addIssuePhotos(session: Session, issueId: string, rawPhotos: FormDataEntryValue[]) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const issue = await db.containerIssue.findFirst({ where: { id: issueId, companyId: session.company.id } });
    if (!issue) throw new Error("Issue not found.");
    const photos = parsePhotos(rawPhotos, issue.companyId, issue.containerId);
    if (photos.length === 0) throw new Error("Choose at least one photo.");
    const existing = await db.containerIssuePhoto.count({ where: { issueId, archivedAt: null } });
    if (existing + photos.length > MAX_PHOTOS) throw new Error(`Up to ${MAX_PHOTOS} photos per report.`);
    await savePhotos(db, session, issue, photos);
    return issue.containerId;
  });
}

export async function reportIssue(
  session: Session,
  containerId: string,
  input: z.infer<typeof issueSchema>,
  rawPhotos: FormDataEntryValue[] = [],
) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const c = await loadContainer(db, session, containerId);
    const photos = parsePhotos(rawPhotos, c.companyId, containerId);
    const issue = await db.containerIssue.create({
      data: {
        ...input,
        companyId: c.companyId,
        containerId,
        projectId: c.currentProjectId,
        reportedByUserId: session.userId,
      },
    });
    await savePhotos(db, session, issue, photos);
    await recordEvent(db, session, c, {
      type: "DAMAGE_REPORTED",
      containerIssueId: issue.id,
      projectId: c.currentProjectId,
      notes: input.description,
    });

    // An out-of-service problem on a box in the yard takes it off the rentable list.
    if (input.severity === "OUT_OF_SERVICE" && c.status === "AVAILABLE") {
      await db.container.update({ where: { id: containerId }, data: { status: "MAINTENANCE" } });
      await recordEvent(db, session, c, {
        type: "STATUS_CHANGED",
        fromStatus: "AVAILABLE",
        toStatus: "MAINTENANCE",
        notes: "Automatically taken out of service because of a reported issue.",
        containerIssueId: issue.id,
      });
    }
    return issue;
  });
}

export const resolveSchema = z.object({
  outcome: z.enum(["RESOLVED", "ACCEPTED"]),
  note: optionalText(1000),
});

export async function resolveIssue(session: Session, issueId: string, input: z.infer<typeof resolveSchema>) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const issue = await db.containerIssue.findFirst({
      where: { id: issueId, companyId: session.company.id, status: "OPEN" },
      include: { container: true },
    });
    if (!issue) throw new Error("Issue not found, or it's already resolved.");
    await db.containerIssue.update({
      where: { id: issueId },
      data: {
        status: input.outcome,
        resolvedAt: new Date(),
        resolvedByUserId: session.userId,
        resolutionNote: input.note,
      },
    });
    await recordEvent(db, session, issue.container, {
      type: "ISSUE_RESOLVED",
      containerIssueId: issueId,
      notes: input.note,
      details: { outcome: input.outcome },
    });
    return issue.containerId;
  });
}

// --------------------------------------------------------------- inspections ---

export const inspectionSchema = z.object({
  cleanliness: z.enum(["CLEAN", "NEEDS_SWEEP", "NEEDS_WASH"]),
  note: optionalText(1000),
});

export async function recordInspection(session: Session, containerId: string, input: z.infer<typeof inspectionSchema>) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const c = await loadContainer(db, session, containerId);
    await recordEvent(db, session, c, {
      type: "INSPECTED",
      notes: input.note,
      projectId: c.currentProjectId,
      details: { cleanliness: input.cleanliness },
    });
  });
}

export const noteSchema = z.object({ note: requiredText("Note", 2000) });

export async function addContainerNote(session: Session, containerId: string, note: string) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const c = await loadContainer(db, session, containerId);
    await recordEvent(db, session, c, { type: "NOTE", notes: note });
  });
}

// --------------------------------------------------------------- maintenance ---

export const startMaintenanceSchema = z.object({
  description: requiredText("What's being done", 500),
  vendor: optionalText(200),
});

export async function startMaintenance(
  session: Session,
  containerId: string,
  input: z.infer<typeof startMaintenanceSchema>,
) {
  requirePermission(canEditContainers(session));
  return withUser(session.userId, async (db) => {
    const c = await loadContainer(db, session, containerId);
    if (RENTAL_STATUSES.includes(c.status)) {
      throw new Error("This box is on a rental. Bring it back to the yard before starting maintenance.");
    }
    if (c.status === "RETIRED") throw new Error("This box is retired.");
    const record = await db.maintenanceRecord.create({
      data: {
        companyId: c.companyId,
        containerId,
        description: input.description,
        vendor: input.vendor,
        startedOn: new Date(new Date().toISOString().slice(0, 10)),
      },
    });
    if (c.status !== "MAINTENANCE") {
      await db.container.update({ where: { id: containerId }, data: { status: "MAINTENANCE" } });
    }
    await recordEvent(db, session, c, {
      type: "MAINTENANCE_STARTED",
      fromStatus: c.status,
      toStatus: "MAINTENANCE",
      maintenanceRecordId: record.id,
      notes: input.description,
    });
  });
}

export const completeMaintenanceSchema = z.object({
  cost: dollarsToCents,
  note: optionalText(1000),
});

export async function completeMaintenance(
  session: Session,
  recordId: string,
  input: z.infer<typeof completeMaintenanceSchema>,
) {
  requirePermission(canEditContainers(session));
  return withUser(session.userId, async (db) => {
    const record = await db.maintenanceRecord.findFirst({
      where: { id: recordId, companyId: session.company.id, status: "OPEN" },
      include: { container: true },
    });
    if (!record) throw new Error("Maintenance record not found, or it's already completed.");
    await db.maintenanceRecord.update({
      where: { id: recordId },
      data: {
        status: "COMPLETED",
        completedOn: new Date(new Date().toISOString().slice(0, 10)),
        costCents: input.cost,
        notes: input.note,
      },
    });
    const stillOpen = await db.maintenanceRecord.count({
      where: { containerId: record.containerId, status: "OPEN" },
    });
    const c = record.container;
    const backToAvailable = stillOpen === 0 && c.status === "MAINTENANCE";
    if (backToAvailable) {
      await db.container.update({ where: { id: c.id }, data: { status: "AVAILABLE" } });
    }
    await recordEvent(db, session, c, {
      type: "MAINTENANCE_COMPLETED",
      fromStatus: c.status,
      toStatus: backToAvailable ? "AVAILABLE" : c.status,
      maintenanceRecordId: recordId,
      notes: input.note,
      details: input.cost !== null ? { costCents: input.cost } : undefined,
    });
    return c.id;
  });
}

// ------------------------------------------------------------ yard moves ---

/** Statuses where the box is physically at one of our yards. */
const AT_YARD: ContainerStatus[] = ["AVAILABLE", "RESERVED", "MAINTENANCE", "IN_STORAGE", "RETIRED"];

export const moveYardSchema = z.object({
  yardId: z.uuid("Choose a yard."),
  note: optionalText(500),
});

/** Move a box that's at a yard to another yard (e.g. St George → Hurricane). */
export async function moveToYard(session: Session, containerId: string, input: z.infer<typeof moveYardSchema>) {
  requirePermission(canEditContainers(session));
  return withUser(session.userId, async (db) => {
    const c = await loadContainer(db, session, containerId);
    if (!AT_YARD.includes(c.status)) {
      throw new Error("This box is at a customer's site. It comes back to a yard with a pickup or to-storage trip.");
    }
    if (c.currentLocationId === input.yardId) throw new Error("The box is already at that yard.");
    const yard = await db.location.findFirst({
      where: { id: input.yardId, companyId: session.company.id, archivedAt: null },
    });
    if (!yard) throw new Error("That yard doesn't belong to this company.");
    const from = c.currentLocationId
      ? await db.location.findUnique({ where: { id: c.currentLocationId }, select: { name: true } })
      : null;

    await db.container.update({ where: { id: containerId }, data: { currentLocationId: yard.id } });

    // A full box in storage: keep its rental's storage yard in step.
    let rentalId: string | undefined;
    if (c.status === "IN_STORAGE") {
      const rental = await db.rental.findFirst({
        where: { containerId, status: "ACTIVE", location: "STORAGE" },
        select: { id: true },
      });
      if (rental) {
        rentalId = rental.id;
        await db.rental.update({ where: { id: rental.id }, data: { storageLocationId: yard.id } });
      }
    }

    await db.containerEvent.create({
      data: {
        companyId: c.companyId,
        containerId,
        type: "TRANSFERRED_LOCATION",
        occurredAt: new Date(),
        recordedByUserId: session.userId,
        fromLocationId: c.currentLocationId,
        toLocationId: yard.id,
        rentalId,
        projectId: c.status === "IN_STORAGE" ? c.currentProjectId : null,
        notes: input.note ?? `Moved from ${from?.name ?? "no yard"} to ${yard.name}.`,
      },
    });
  });
}
