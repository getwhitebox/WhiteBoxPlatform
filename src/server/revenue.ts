// Revenue report: money received and amounts invoiced between two dates.
// Sales tax is always kept out: it belongs to the state, not the company.
import "server-only";
import { withUser } from "@/lib/db";
import type { Session } from "@/lib/session";
import { bucketsFor, parseDay, receivedDay, splitPayments } from "@/lib/revenue";
import { canBill } from "@/server/invoices";
import { requirePermission } from "@/server/permissions";
import type { InvoiceLineKind } from "@/generated/prisma/client";

export type RevenueKind = InvoiceLineKind | "UNMATCHED";
const DAY = 86400000;

/** One side of the report (received or invoiced), added up three ways. */
function tally() {
  const byKind = new Map<RevenueKind, number>();
  const byBucket = new Map<string, number>();
  const byCustomer = new Map<string, { id: string; name: string; cents: number }>();
  const t = { revenueCents: 0, taxCents: 0 };
  return {
    add(bucket: string, customer: { id: string; displayName: string }, kind: RevenueKind, cents: number) {
      if (cents === 0) return;
      t.revenueCents += cents;
      byKind.set(kind, (byKind.get(kind) ?? 0) + cents);
      byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + cents);
      const c = byCustomer.get(customer.id) ?? { id: customer.id, name: customer.displayName, cents: 0 };
      c.cents += cents;
      byCustomer.set(customer.id, c);
    },
    tax(cents: number) {
      t.taxCents += cents;
    },
    done: () => ({
      ...t,
      byBucket,
      kinds: [...byKind].map(([kind, cents]) => ({ kind, cents })).sort((a, b) => b.cents - a.cents),
      customers: [...byCustomer.values()].sort((a, b) => b.cents - a.cents),
    }),
  };
}

/** Both days are included. */
export async function revenueReport(session: Session, from: string, to: string) {
  requirePermission(canBill(session));
  if (!parseDay(from) || !parseDay(to) || from > to) throw new Error("Choose a start and end date.");
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const buckets = bucketsFor(from, to);
  const companyId = session.company.id;
  const lineSelect = { where: { voidedAt: null }, select: { kind: true, amountCents: true, taxCents: true } } as const;
  const customer = { select: { id: true, displayName: true } } as const;

  return withUser(session.userId, async (db) => {
    // One query at a time: they share one transaction.
    const billed = await db.invoice.findMany({
      where: { companyId, status: { not: "VOID" }, issueDate: { gte: start, lte: end } },
      select: { issueDate: true, taxIncluded: true, customer, lines: lineSelect },
    });
    // A day wider on each side; the exact day is checked in the company's time zone.
    const wide = { gte: new Date(start.getTime() - DAY), lt: new Date(end.getTime() + 2 * DAY) };
    const paid = await db.invoice.findMany({
      where: { companyId, payments: { some: { receivedAt: wide } } },
      select: {
        taxIncluded: true,
        customer,
        lines: lineSelect,
        payments: { orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }], select: { amountCents: true, receivedAt: true } },
      },
    });

    const invoiced = tally();
    for (const inv of billed) {
      const bucket = buckets.keyOf(inv.issueDate.toISOString().slice(0, 10));
      for (const l of inv.lines) {
        invoiced.add(bucket, inv.customer, l.kind, l.amountCents - (inv.taxIncluded ? l.taxCents : 0));
        invoiced.tax(l.taxCents);
      }
    }

    const received = tally();
    let payments = 0;
    for (const inv of paid) {
      const net = inv.lines.map((l) => l.amountCents - (inv.taxIncluded ? l.taxCents : 0));
      const tax = inv.lines.reduce((s, l) => s + l.taxCents, 0);
      const parts = splitPayments([...net, tax], inv.payments.map((p) => p.amountCents));
      inv.payments.forEach((p, i) => {
        const on = receivedDay(p.receivedAt, session.company.timeZone);
        if (on < from || on > to) return;
        payments++;
        const bucket = buckets.keyOf(on);
        inv.lines.forEach((l, j) => received.add(bucket, inv.customer, l.kind, parts[i][j]));
        received.tax(parts[i][net.length]);
        received.add(bucket, inv.customer, "UNMATCHED", parts[i][net.length + 1]);
      });
    }

    return { unit: buckets.unit, buckets: buckets.list, invoiced: { ...invoiced.done(), count: billed.length }, received: { ...received.done(), count: payments } };
  });
}
