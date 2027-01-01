// =============================================================================
// Job sites (stored as "projects"): each customer can have many.
// =============================================================================
import "server-only";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { formatPhone } from "@/lib/format";
import { audit } from "@/server/audit";
import { optionalDate, optionalText, optionalUuid, requiredText } from "@/server/forms";
import { OPEN_RENTAL_STATUSES } from "@/server/customers";
import { canEditCustomers, requirePermission } from "@/server/permissions";
import type { Prisma, ProjectStatus } from "@/generated/prisma/client";

export const JOB_SITE_STATUS_LABELS: Record<ProjectStatus, string> = {
  QUOTE: "Quote",
  ACTIVE: "Active",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

/** No name typed? The street address is the name. */
const nameFromAddress = (v: unknown) => {
  const o = v as Record<string, unknown> | null;
  return o && typeof o === "object" && !String(o.name ?? "").trim() ? { ...o, name: o.siteAddressLine1 } : v;
};

export const jobSiteSchema = z.preprocess(nameFromAddress, z.object({
  name: requiredText("A street address or a job site name"),
  status: z.enum(["QUOTE", "ACTIVE", "COMPLETED", "CANCELLED"]),
  customerReference: optionalText(100),
  siteAddressLine1: optionalText(200),
  siteAddressLine2: optionalText(200),
  siteCity: optionalText(100),
  siteState: optionalText(50),
  sitePostalCode: optionalText(20),
  newAddressLine1: optionalText(200),
  newAddressLine2: optionalText(200),
  newCity: optionalText(100),
  newState: optionalText(50),
  newPostalCode: optionalText(20),
  taxAreaId: optionalUuid,
  newTaxAreaId: optionalUuid,
  accessCode: optionalText(100),
  placementInstructions: optionalText(2000),
  doorFacing: z.enum(["TOWARD_HOUSE", "TOWARD_STREET", "OTHER", ""]).optional().transform((v) => v || null),
  siteContactName: optionalText(150),
  siteContactPhone: optionalText(40),
  startDate: optionalDate,
  endDate: optionalDate,
  notes: optionalText(5000),
}));

export type JobSiteInput = z.infer<typeof jobSiteSchema>;

function toData(input: JobSiteInput) {
  return {
    ...input,
    siteContactPhone: input.siteContactPhone ? formatPhone(input.siteContactPhone) : null,
  };
}

/** A chosen tax area must belong to this company (no cross-company links). */
async function checkTaxAreas(db: Db, session: Session, input: JobSiteInput) {
  const ids = [input.taxAreaId, input.newTaxAreaId].filter((x): x is string => Boolean(x));
  if (!ids.length) return;
  const n = await db.taxArea.count({ where: { id: { in: ids }, companyId: session.company.id } });
  if (n !== new Set(ids).size) throw new Error("Choose a tax area from the list.");
}

export async function listJobSites(
  session: Session,
  filters: { q?: string; status?: ProjectStatus | "OPEN" },
) {
  const q = filters.q?.trim();
  const statusFilter: Prisma.ProjectWhereInput =
    filters.status === "OPEN" || !filters.status
      ? { status: { in: ["QUOTE", "ACTIVE"] } }
      : { status: filters.status };

  return withUser(session.userId, (db) =>
    db.project.findMany({
      where: {
        companyId: session.company.id,
        archivedAt: null,
        ...statusFilter,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { siteAddressLine1: { contains: q, mode: "insensitive" } },
                { siteCity: { contains: q, mode: "insensitive" } },
                { customerReference: { contains: q, mode: "insensitive" } },
                { customer: { displayName: { contains: q, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 300,
      select: {
        id: true,
        name: true,
        status: true,
        siteAddressLine1: true,
        siteCity: true,
        customerReference: true,
        newAddressLine1: true,
        customer: { select: { id: true, displayName: true } },
        _count: { select: { rentals: { where: { status: { in: [...OPEN_RENTAL_STATUSES] } } } } },
      },
    }),
  );
}

export async function getJobSite(session: Session, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return withUser(session.userId, async (db) => {
    const site = await db.project.findFirst({
      where: { id, companyId: session.company.id },
      include: {
        customer: {
          select: {
            id: true,
            displayName: true,
            phone: true,
            email: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
          },
        },
        rentals: {
          orderBy: [{ status: "asc" }, { createdAt: "desc" }],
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
            doorFacing: true,
            container: { select: { id: true, unitNumber: true, status: true } },
          },
        },
      },
    });
    if (!site) return null;

    const notes = await db.activityNote.findMany({
      where: { companyId: session.company.id, subjectType: "PROJECT", subjectId: id, archivedAt: null },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { author: { select: { fullName: true, email: true } } },
    });
    return { site, notes };
  });
}

/** Customer's address, used to pre-fill a new job site. */
export async function getCustomerForNewSite(session: Session, customerId: string) {
  if (!z.uuid().safeParse(customerId).success) return null;
  return withUser(session.userId, (db) =>
    db.customer.findFirst({
      where: { id: customerId, companyId: session.company.id, archivedAt: null },
      select: {
        id: true,
        displayName: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
      },
    }),
  );
}

export async function createJobSite(session: Session, customerId: string, input: JobSiteInput) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    // The customer must exist in the current company (no cross-company links).
    const customer = await db.customer.findFirst({
      where: { id: customerId, companyId: session.company.id, archivedAt: null },
      select: { id: true },
    });
    if (!customer) throw new Error("Customer not found.");
    await checkTaxAreas(db, session, input);

    const site = await db.project.create({
      data: { ...toData(input), customerId, companyId: session.company.id },
    });
    await audit(db, session, { action: "create", entityType: "JobSite", entityId: site.id, after: site });
    return site;
  });
}

export async function updateJobSite(session: Session, id: string, input: JobSiteInput) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const before = await db.project.findFirst({ where: { id, companyId: session.company.id } });
    if (!before) throw new Error("Job site not found.");
    await checkTaxAreas(db, session, input);
    const after = await db.project.update({ where: { id }, data: toData(input) });
    await audit(db, session, { action: "update", entityType: "JobSite", entityId: id, before, after });
    return after;
  });
}

export type NextStep = { done: boolean; label: string; href?: string; action?: string };

/** The path from booking to delivery for one job site, and what's still missing. */
export async function getNextSteps(session: Session, id: string): Promise<NextStep[]> {
  if (!canEditCustomers(session)) return [];
  return withUser(session.userId, async (db) => {
    const companyId = session.company.id;
    const site = await db.project.findFirst({
      where: { id, companyId, archivedAt: null, status: { in: ["QUOTE", "ACTIVE"] } },
      select: { customerId: true, doorFacing: true, rentals: { where: { status: { in: ["RESERVED", "ACTIVE"] }, archivedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, status: true, autoBill: true, container: { select: { unitNumber: true } } } } },
    });
    if (!site) return [];
    const boxes = site.rentals;
    // Boxes that are out already: nothing left to set up.
    if (boxes.length > 0 && boxes.every((r) => r.status === "ACTIVE")) return [];
    const trips = await db.job.findMany({ where: { companyId, projectId: id, type: "DELIVERY", archivedAt: null, status: { in: ["SCHEDULED", "EN_ROUTE"] } }, select: { rentalId: true } });
    const contract = await db.contract.findFirst({ where: { companyId, projectId: id, status: { not: "VOID" } }, orderBy: [{ signedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], select: { id: true, status: true } });
    const invoice = await db.invoice.findFirst({ where: { companyId, projectId: id, status: "OPEN", sentAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, number: true } });
    const invoiced = await db.invoice.count({ where: { companyId, projectId: id, status: { not: "VOID" } } });
    const unscheduled = boxes.find((r) => r.status === "RESERVED" && !trips.some((t) => t.rentalId === r.id));

    return [
      { done: boxes.length > 0, label: boxes.length ? `Reserved: ${boxes.map((b) => b.container.unitNumber).join(", ")}` : "Reserve a box", href: `/sites/${id}/add-boxes`, action: "Choose boxes" },
      { done: boxes.length > 0 && !unscheduled, label: unscheduled ? `Schedule the delivery of ${unscheduled.container.unitNumber}` : "Schedule the delivery", href: unscheduled && `/rentals/${unscheduled.id}`, action: "Schedule" },
      { done: Boolean(site.doorFacing), label: site.doorFacing ? "Door direction set" : "Ask which way the doors should face", href: `/sites/${id}/edit`, action: "Set" },
      contract
        ? { done: contract.status === "SIGNED", label: contract.status === "SIGNED" ? "Contract signed" : "Contract is waiting for a signature", href: `/contracts/${contract.id}`, action: "Open" }
        : { done: false, label: "Get the contract signed", href: boxes.length ? `/contracts/new?customer=${site.customerId}&site=${id}` : undefined, action: "Make contract" },
      { done: invoiced > 0 && !invoice, label: invoice ? `Send invoice ${invoice.number}` : invoiced ? "Invoice sent" : "Send the first invoice (made when the delivery is scheduled)", href: invoice ? `/invoices/${invoice.id}` : undefined, action: "Open" },
    ];
  });
}
