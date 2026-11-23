// Shared clean-up for smoke tests: void any open invoices left on the
// "TEST – …" customers they create, so dev totals aren't inflated.
// Run on its own: npx tsx scripts/test-cleanup.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

export async function voidTestInvoices(db: PrismaClient) {
  const r = await db.invoice.updateMany({
    where: { status: "OPEN", customer: { displayName: { startsWith: "TEST" } } },
    data: { status: "VOID", voidedAt: new Date(), voidReason: "Smoke test clean-up" },
  });
  return r.count;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/test-cleanup.ts")) {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  voidTestInvoices(db)
    .then((n) => console.log(`Voided ${n} test invoice(s).`))
    .finally(() => db.$disconnect());
}
