// Checks the revenue report (DEV): date ranges, tax kept out, payments split.
// Uses invoices dated 2003 so real figures aren't touched.
// Run: npx tsx --conditions=react-server scripts/smoke-revenue.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { voidTestInvoices } from "./test-cleanup";
import { PrismaClient } from "../src/generated/prisma/client";
import { bucketsFor, periodFor, receivedDay, splitPayments } from "../src/lib/revenue";
import type { Session } from "../src/lib/session";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createManualInvoice, lineSchema, manualInvoiceSchema, paymentSchema, recordPayment } from "../src/server/invoices";
import { revenueReport } from "../src/server/revenue";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean, extra?: unknown) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond ? "" : `  → ${JSON.stringify(extra)}`}`); if (!cond) process.exitCode = 1; };
const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);

async function main() {
  const T = "2026-12-31";
  const r = (q: Parameters<typeof periodFor>[0], today = T) => { const p = periodFor(q, today); return `${p.from}..${p.to}`; };
  ok("month by default", r({}) === "2026-12-01..2026-12-31");
  ok("quarters", r({ view: "quarter" }) === "2026-10-01..2026-12-31" && r({ view: "quarter", on: "2026-05-20" }) === "2026-04-01..2026-06-30");
  ok("year to date", r({ view: "ytd" }, "2027-02-10") === "2027-01-01..2027-02-10" && r({ view: "ytd", on: "2026-01-01" }, "2027-02-10") === "2026-01-01..2026-02-10");
  ok("year to date on Feb 29", r({ view: "ytd", on: "2027-01-01" }, "2028-02-29") === "2027-01-01..2027-02-28");
  ok("full year is Jan 1 to Dec 31", r({ view: "year", on: "2025-07-04" }) === "2025-01-01..2025-12-31");
  ok("chosen dates, also when typed backwards", r({ view: "custom", from: "2026-03-09", to: "2026-02-01" }) === "2026-02-01..2026-03-09");
  ok("nonsense dates are ignored", r({ view: "month", on: "2026-02-31" }) === "2026-12-01..2026-12-31");
  const dec = periodFor({}, T), nov = periodFor({ on: "2026-11-01" }, T);
  ok("no arrow into the future", dec.next === undefined && nov.next === "2026-12-01" && dec.prev === "2026-11-01" && periodFor({ on: "2026-01-01" }, T).prev === "2025-12-01");
  ok("bars: days, months, years", bucketsFor("2026-12-01", "2026-12-31").list.length === 31 && bucketsFor("2026-01-01", "2026-12-31").list.length === 12 && bucketsFor("2020-01-01", "2026-12-31").list.length === 7);
  ok("typed-in payment date is kept; online payment uses local time", receivedDay(new Date("2026-12-31T00:00:00Z"), "America/Denver") === "2026-12-31" && receivedDay(new Date("2027-01-01T05:00:00Z"), "America/Denver") === "2026-12-31");
  const s = splitPayments([10000, 5000, -2000, 777], [3333, 3333, 7111]);
  ok("a fully paid invoice splits to the exact cent", [10000, 5000, -2000, 777, 0].every((w, i) => sum(s.map((p) => p[i])) === w) && s.every((p, i) => sum(p) === [3333, 3333, 7111][i]), s);
  ok("overpayment and voided invoice land in 'not matched'", splitPayments([1000], [1500])[0].join() === "1000,500" && splitPayments([], [700])[0].join() === "700");

  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const get = () => revenueReport(session, "2003-12-01", "2003-12-31");
  const before = await get();
  const cust = await createCustomer(session, customerSchema.parse({ businessName: "TEST – Revenue smoke" }));
  const make = async (included: boolean) => {
    const id = await createManualInvoice(session, cust.id, manualInvoiceSchema.parse({}), [lineSchema.parse({ description: "Cleaning", amount: "100", kind: "CLEANING" }), lineSchema.parse({ description: "Dent", amount: "50", kind: "DAMAGE" })]);
    // Same invoice, dated 2003, with $10 tax on the cleaning.
    const line = await owner.invoiceLine.findFirstOrThrow({ where: { invoiceId: id, kind: "CLEANING" } });
    await owner.invoiceLine.update({ where: { id: line.id }, data: { taxCents: 1000 } });
    await owner.invoice.update({ where: { id }, data: { issueDate: new Date("2003-12-31T00:00:00Z"), taxCents: 1000, taxIncluded: included, subtotalCents: included ? 14000 : 15000, totalCents: included ? 15000 : 16000 } });
    return id;
  };
  const a = await make(false);
  await recordPayment(session, a, paymentSchema.parse({ amount: "80", method: "CHECK", receivedOn: "2003-12-31" }));
  await recordPayment(session, a, paymentSchema.parse({ amount: "80", method: "CHECK", receivedOn: "2004-01-01" }));
  await make(true); // not paid
  const after = await get();
  const mine = (x: typeof after, side: "received" | "invoiced") => x[side].customers.find((c) => c.id === cust.id)?.cents;
  ok("invoiced: $150 + $140 without tax, paid or not", mine(after, "invoiced") === 29000, mine(after, "invoiced"));
  ok("received: only December's half, $75 without its $5 tax", mine(after, "received") === 7500, mine(after, "received"));
  ok("tax is counted apart", after.invoiced.taxCents - before.invoiced.taxCents === 2000 && after.received.taxCents - before.received.taxCents === 500);
  for (const side of ["received", "invoiced"] as const) {
    const x = after[side];
    ok(`${side}: types, customers and bars all add up to the total`, [x.kinds.map((k) => k.cents), x.customers.map((c) => c.cents), [...x.byBucket.values()]].every((l) => sum(l) === x.revenueCents));
  }
  const jan = await revenueReport(session, "2004-01-01", "2004-01-31");
  ok("the January payment lands in January", mine(jan, "received") === 7500);
  let blocked = false;
  try { await revenueReport({ ...session, isPlatformAdmin: false, roles: ["DRIVER"] } as Session, "2003-12-01", "2003-12-31"); } catch { blocked = true; }
  ok("drivers can't see revenue", blocked);
  await voidTestInvoices(owner);
  await setCustomerArchived(session, cust.id, true);
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => owner.$disconnect());
