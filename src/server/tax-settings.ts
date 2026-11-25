// Settings → Sales tax: tax areas (cities / location codes) and their dated
// rates. Rates are never edited in place for a past quarter – a new quarter
// is a new rate with a later start date, so old invoices keep their rate.
import "server-only";
import { z } from "zod";
import { withUser } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { optionalText, requiredText } from "@/server/forms";
import { requirePermission } from "@/server/permissions";

export async function listTaxAreas(session: Session) {
  return withUser(session.userId, (db) =>
    db.taxArea.findMany({
      where: { companyId: session.company.id, archivedAt: null },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        code: true,
        cities: true,
        rates: { orderBy: { effectiveFrom: "desc" }, select: { id: true, rateMilli: true, effectiveFrom: true, source: true } },
      },
    }),
  );
}

/** Short list for drop-downs (job site form). */
export async function taxAreaOptions(session: Session) {
  return withUser(session.userId, (db) =>
    db.taxArea.findMany({ where: { companyId: session.company.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } }),
  );
}

export const taxAreaSchema = z.object({
  name: requiredText("name", 80),
  code: z.string().trim().min(1, "Enter the state's location code, e.g. 27-020.").max(20),
  cities: z
    .string()
    .trim()
    .optional()
    .transform((v) =>
      (v ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 20),
    ),
  notes: optionalText(300),
});

export async function saveTaxArea(session: Session, id: string | null, input: z.infer<typeof taxAreaSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const clash = await db.taxArea.findFirst({ where: { companyId: session.company.id, code: input.code, ...(id ? { id: { not: id } } : {}) } });
    if (clash) throw new Error(`Tax area code ${input.code} is already used by ${clash.name}.`);
    if (id) {
      const before = await db.taxArea.findFirst({ where: { id, companyId: session.company.id } });
      if (!before) throw new Error("Tax area not found.");
      const after = await db.taxArea.update({ where: { id }, data: input });
      await audit(db, session, { action: "update", entityType: "TaxArea", entityId: id, before, after });
      return after;
    }
    const created = await db.taxArea.create({ data: { ...input, companyId: session.company.id } });
    await audit(db, session, { action: "create", entityType: "TaxArea", entityId: created.id, after: created });
    return created;
  });
}

export const taxRateSchema = z.object({
  rate: z
    .string()
    .trim()
    .transform((v) => v.replace("%", "").trim())
    .refine((v) => /^\d{1,2}(\.\d{1,3})?$/.test(v), "Enter the combined rate like 6.75 (up to 3 decimals).")
    .transform((v) => Math.round(Number(v) * 1000)),
  effectiveFrom: z.iso.date("Choose the date the rate starts."),
  source: optionalText(200),
});

/**
 * Sales tax report for one month, by tax area – the numbers for the state
 * return. Based on invoice date (charges billed that month, paid or not);
 * void invoices and removed charges are left out.
 */
export async function salesTaxReport(session: Session, month: string, canView: boolean) {
  requirePermission(canView);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a month.");
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(y, m, 1));
  return withUser(session.userId, async (db) => {
    const lines = await db.invoiceLine.findMany({
      where: { companyId: session.company.id, voidedAt: null, invoice: { status: { not: "VOID" }, issueDate: { gte: from, lt: to } } },
      select: {
        amountCents: true,
        taxCents: true,
        taxRateMilli: true,
        taxAreaId: true,
        taxArea: { select: { name: true, code: true } },
        invoice: { select: { taxIncluded: true } },
      },
    });
    type Row = { key: string; name: string; code: string; rates: Set<number>; salesCents: number; taxableCents: number; exemptCents: number; taxCents: number };
    const rows = new Map<string, Row>();
    for (const l of lines) {
      const key = l.taxAreaId ?? "none";
      const row = rows.get(key) ?? { key, name: l.taxArea?.name ?? "No tax area", code: l.taxArea?.code ?? "—", rates: new Set(), salesCents: 0, taxableCents: 0, exemptCents: 0, taxCents: 0 };
      // Sales are reported without the tax in them.
      const net = l.invoice.taxIncluded ? l.amountCents - l.taxCents : l.amountCents;
      row.salesCents += net;
      if (l.taxCents !== 0) {
        row.taxableCents += net;
        row.taxCents += l.taxCents;
        row.rates.add(l.taxRateMilli);
      } else row.exemptCents += net;
      rows.set(key, row);
    }
    const list = [...rows.values()]
      .map((r) => ({ ...r, rates: [...r.rates].sort((a, b) => a - b) }))
      .sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : a.code.localeCompare(b.code)));
    const sum = (k: "salesCents" | "taxableCents" | "exemptCents" | "taxCents") => list.reduce((s, r) => s + r[k], 0);
    return { rows: list, totals: { salesCents: sum("salesCents"), taxableCents: sum("taxableCents"), exemptCents: sum("exemptCents"), taxCents: sum("taxCents") }, lineCount: lines.length };
  });
}

/** Adds a rate from a date on; the same start date again corrects that rate. */
export async function addTaxRate(session: Session, taxAreaId: string, input: z.infer<typeof taxRateSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const area = await db.taxArea.findFirst({ where: { id: taxAreaId, companyId: session.company.id } });
    if (!area) throw new Error("Tax area not found.");
    const effectiveFrom = new Date(`${input.effectiveFrom}T00:00:00Z`);
    const rate = await db.taxRate.upsert({
      where: { taxAreaId_effectiveFrom: { taxAreaId, effectiveFrom } },
      update: { rateMilli: input.rate, source: input.source },
      create: { companyId: session.company.id, taxAreaId, rateMilli: input.rate, effectiveFrom, source: input.source },
    });
    await audit(db, session, { action: "update", entityType: "TaxArea", entityId: taxAreaId, after: { rate: rate.rateMilli / 1000, from: input.effectiveFrom } });
    return rate;
  });
}
