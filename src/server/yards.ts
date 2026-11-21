// Yards, depots and offices (stored as "locations").
import "server-only";
import { z } from "zod";
import { withUser } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { optionalText, requiredText } from "@/server/forms";
import { requirePermission } from "@/server/permissions";

export const yardSchema = z.object({
  name: requiredText("Name", 100),
  type: z.enum(["YARD", "DEPOT", "OFFICE"]),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: optionalText(100),
  state: optionalText(50),
  postalCode: optionalText(20),
  notes: optionalText(2000),
});

export async function listYards(session: Session) {
  return withUser(session.userId, (db) =>
    db.location.findMany({
      where: { companyId: session.company.id },
      orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
      include: {
        _count: {
          select: {
            currentContainers: { where: { archivedAt: null, status: { not: "RETIRED" } } },
            homeContainers: { where: { archivedAt: null, status: { not: "RETIRED" } } },
          },
        },
      },
    }),
  );
}

export async function saveYard(session: Session, id: string | null, input: z.infer<typeof yardSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const clash = await db.location.findFirst({
      where: {
        companyId: session.company.id,
        archivedAt: null,
        name: { equals: input.name, mode: "insensitive" },
        ...(id ? { id: { not: id } } : {}),
      },
    });
    if (clash) throw new Error("A yard with that name already exists.");
    if (id) {
      const before = await db.location.findFirst({ where: { id, companyId: session.company.id } });
      if (!before) throw new Error("Yard not found.");
      const after = await db.location.update({ where: { id }, data: input });
      await audit(db, session, { action: "update", entityType: "Location", entityId: id, before, after });
    } else {
      const created = await db.location.create({ data: { ...input, companyId: session.company.id } });
      await audit(db, session, { action: "create", entityType: "Location", entityId: created.id, after: created });
    }
  });
}

export async function setYardArchived(session: Session, id: string, archived: boolean, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const yard = await db.location.findFirst({ where: { id, companyId: session.company.id } });
    if (!yard) throw new Error("Yard not found.");
    if (archived) {
      const boxesHere = await db.container.count({
        where: { currentLocationId: id, archivedAt: null, status: { not: "RETIRED" } },
      });
      if (boxesHere > 0) throw new Error(`This yard still has ${boxesHere} box${boxesHere === 1 ? "" : "es"} in it. Move them first.`);
      const active = await db.location.count({ where: { companyId: session.company.id, archivedAt: null } });
      if (active <= 1) throw new Error("You need at least one yard.");
    }
    await db.location.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await audit(db, session, { action: archived ? "archive" : "restore", entityType: "Location", entityId: id });
  });
}
