// Cash flow (from the bank) and an estimate of profit (revenue in the app
// minus expenses at the bank).
import "server-only";
import { withUser } from "@/lib/db";
import type { Session } from "@/lib/session";
import { bucketsFor } from "@/lib/revenue";
import { countedTxns } from "@/server/banking";
import { canManageSettings, requirePermission } from "@/server/permissions";
import { revenueReport } from "@/server/revenue";
import type { BankTreatment } from "@/generated/prisma/client";

type Side = "in" | "out";
/** A refund lowers its expense; loans, owner money and unsorted go by direction. */
export function sideOf(treatment: BankTreatment | null, amountCents: number): Side {
  if (treatment === "EXPENSE") return "out";
  if (treatment === "CUSTOMER_PAYMENT" || treatment === "OTHER_INCOME") return "in";
  return amountCents > 0 ? "in" : "out";
}

export async function cashFlowReport(session: Session, from: string, to: string) {
  requirePermission(canManageSettings(session));
  const revenue = await revenueReport(session, from, to);
  const companyId = session.company.id;
  const { txns, first, accounts } = await withUser(session.userId, async (db) => ({
    txns: await db.bankTransaction.findMany({
      where: { ...countedTxns(companyId), date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
      select: { date: true, amountCents: true, category: { select: { key: true, name: true, treatment: true } } },
    }),
    first: (await db.bankTransaction.aggregate({ where: countedTxns(companyId), _min: { date: true } }))._min.date,
    accounts: await db.bankAccount.count({ where: { companyId } }),
  }));

  const buckets = bucketsFor(from, to);
  const byBucket = new Map<string, { in: number; out: number }>();
  const groups = new Map<string, { key: string; name: string; side: Side; treatment: BankTreatment | null; cents: number }>();
  const total = { in: 0, out: 0 }; // both above zero
  const byTreatment = { EXPENSE: 0, CUSTOMER_PAYMENT: 0, OTHER_INCOME: 0, NOT_PROFIT: 0, TRANSFER: 0 };
  const unsorted = { count: 0, in: 0, out: 0 };
  for (const t of txns) {
    const treatment = t.category?.treatment ?? null;
    if (treatment === "TRANSFER") continue;
    const side = sideOf(treatment, t.amountCents);
    const cents = side === "in" ? t.amountCents : -t.amountCents;
    total[side] += cents;
    const bucket = buckets.keyOf(t.date.toISOString().slice(0, 10));
    const b = byBucket.get(bucket) ?? { in: 0, out: 0 };
    b[side] += cents;
    byBucket.set(bucket, b);
    if (treatment) byTreatment[treatment] += cents;
    else {
      unsorted.count++;
      unsorted[side] += cents;
    }
    const id = `${side}:${t.category?.key ?? "unsorted"}`;
    const g = groups.get(id) ?? { key: t.category?.key ?? "unsorted", name: t.category?.name ?? "Not sorted yet", side, treatment, cents: 0 };
    g.cents += cents;
    groups.set(id, g);
  }
  const list = [...groups.values()].sort((a, b) => b.cents - a.cents);
  // Unsorted money out counts as an expense until someone sorts it, so the
  // estimate errs on the low side.
  const expenses = byTreatment.EXPENSE + unsorted.out;
  const revenueCents = revenue.received.revenueCents;
  return {
    unit: buckets.unit,
    buckets: buckets.list.map((b) => ({ ...b, ...(byBucket.get(b.key) ?? { in: 0, out: 0 }) })),
    moneyIn: list.filter((g) => g.side === "in"),
    moneyOut: list.filter((g) => g.side === "out"),
    total,
    left: total.in - total.out,
    unsorted,
    customerDeposits: byTreatment.CUSTOMER_PAYMENT,
    profit: { revenue: revenueCents, salesTax: revenue.received.taxCents, otherIncome: byTreatment.OTHER_INCOME, expenses, estimate: revenueCents + byTreatment.OTHER_INCOME - expenses },
    count: txns.length,
    firstDay: first?.toISOString().slice(0, 10) ?? null,
    connected: accounts > 0,
  };
}
