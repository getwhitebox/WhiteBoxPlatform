// Smoke test for invoicing (DEV). Creates a test customer and rental on box
// ZZ999, walks it through delivery → monthly billing → storage → redelivery →
// pickup, and checks the invoices at every step. No real email or payments.
// Run: npx tsx --conditions=react-server scripts/smoke-billing.ts
import "dotenv/config";
import { voidTestInvoices } from "./test-cleanup";
import { createHmac } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { changeStatus } from "../src/server/containers";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createJobSite, jobSiteSchema } from "../src/server/job-sites";
import { createRentals, newRentalSchema, todayIn } from "../src/server/rentals";
import { cancelJob, completeJob, completeSchema, rescheduleJob, rescheduleSchema, scheduleJob, scheduleSchema } from "../src/server/jobs";
import { addDays, addMonths, applyOutcome, computeTotals, finalRentSummary, nextPeriodStart, prorateThirds, runBilling } from "../src/server/billing";
import { recordPayment, paymentSchema, voidInvoice, createManualInvoice, manualInvoiceSchema, removeInvoiceLine, addInvoiceLine, lineSchema, composeInvoiceEmail } from "../src/server/invoices";
import { verifyStripeSignature } from "../src/lib/payments/stripe";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra !== undefined ? `  → ${JSON.stringify(extra)}` : ""}`);
  if (!cond) process.exitCode = 1;
};
const throws = async (label: string, fn: () => Promise<unknown>, match?: string) => {
  try {
    await fn();
    ok(label, false, "did not throw");
  } catch (e) {
    ok(label, !match || String(e instanceof Error ? e.message : e).toLowerCase().includes(match.toLowerCase()), e instanceof Error ? e.message : e);
  }
};

async function main() {
  // ---- date and money rules (no database) ----
  ok("Jan 31 + 1 month = Feb 28", addMonths("2026-01-31", 1) === "2026-02-28");
  ok("anniversary keeps the 31st (Jan 31 → Mar 31)", nextPeriodStart("2026-01-31", "2026-02-28", "MONTHLY") === "2026-03-31");
  ok("Dec 14 + 1 month = Jan 14 next year", addMonths("2026-12-14", 1) === "2027-01-14");
  ok("weekly period", nextPeriodStart("2026-11-02", "2026-11-02", "WEEKLY") === "2026-11-09");
  ok("proration: pickup on the rent day → nothing", prorateThirds("2026-12-05", "2026-12-05") === 0);
  ok("proration: 1 and 10 days in → 1/3", prorateThirds("2026-12-05", "2026-12-06") === 1 && prorateThirds("2026-12-05", "2026-12-15") === 1);
  ok("proration: 11 and 20 days in → 2/3", prorateThirds("2026-12-05", "2026-12-16") === 2 && prorateThirds("2026-12-05", "2026-12-25") === 2);
  ok("proration: 21+ days in → full", prorateThirds("2026-12-05", "2026-12-26") === 3 && prorateThirds("2026-12-28", "2027-01-20") === 3);
  const lines = [{ amountCents: 28000, taxCategory: "SERVICE" as const }, { amountCents: 18500, taxCategory: "RENTAL" as const }];
  ok("no tax by default", computeTotals(lines, { taxRateBps: 0, taxRentals: false, taxServices: false }).taxCents === 0);
  ok("tax on rentals only leaves the first service untaxed", computeTotals(lines, { taxRateBps: 675, taxRentals: true, taxServices: false }).taxCents === 1249);

  // ---- webhook signature check ----
  const secret = "whsec_test_only";
  const body = JSON.stringify({ type: "checkout.session.completed" });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  let good = true;
  try { verifyStripeSignature(body, `t=${t},v1=${sig}`, secret); } catch { good = false; }
  ok("genuine webhook signature accepted", good);
  let forged = false;
  try { verifyStripeSignature(body.replace("completed", "expired"), `t=${t},v1=${sig}`, secret); } catch { forged = true; }
  ok("tampered webhook rejected", forged);

  // ---- full rental flow ----
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const today = todayIn(company.timeZone);
  const tomorrow = addDays(today, 1);
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (box.status !== "AVAILABLE") await changeStatus(session, box.id, { toStatus: "AVAILABLE", note: "Billing smoke test" });

  const cust = await createCustomer(session, customerSchema.parse({ firstName: "Bill", businessName: "TEST – Billing smoke", email: "bill.smoke@example.test" }));
  const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ name: "9 Invoice Ln", status: "ACTIVE", siteAddressLine1: "9 Invoice Ln", siteCity: "St George", siteState: "UT" }));
  await owner.project.update({ where: { id: site.id }, data: { newAddressLine1: "10 New Home Dr", newCity: "Hurricane", newState: "UT" } });
  const [rentalId] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY", deliveryFee: "95", pickupFee: "95" }));
  await owner.rental.update({ where: { id: rentalId }, data: { redeliveryFeeCents: 12500 } });

  const firstLines = () => owner.invoiceLine.findMany({ where: { rentalId, kind: "FIRST_SERVICE", voidedAt: null }, include: { invoice: true } });

  // 1. Scheduling the delivery creates the first invoice: ONE service line, rent + delivery
  const d1 = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "DELIVERY", date: tomorrow, plannedTime: "10:00" }));
  let first = await firstLines();
  ok("first invoice created when delivery is scheduled", first.length === 1);
  ok("first invoice is one service line of $280 (185 + 95)", first[0]?.amountCents === 28000 && first[0]?.taxCategory === "SERVICE");
  ok("first invoice has no sales tax and is due on delivery day", first[0]?.invoice.taxCents === 0 && first[0]?.invoice.totalCents === 28000 && first[0]?.invoice.dueDate.toISOString().slice(0, 10) === tomorrow);
  ok("invoice gets a number like INV-1001", /^[A-Za-z0-9-]*\d+$/.test(first[0]?.invoice.number ?? ""), first[0]?.invoice.number);

  // 2. Cancelling and rescheduling the delivery doesn't bill twice
  await cancelJob(session, d1.job.id);
  const d2 = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "DELIVERY", date: tomorrow }));
  first = await firstLines();
  ok("re-scheduled delivery doesn't create a second first invoice", first.length === 1);

  // 3. Email wording
  const forEmail = await owner.invoice.findUniqueOrThrow({
    where: { id: first[0].invoiceId },
    include: { customer: { select: { firstName: true, displayName: true, email: true } }, lines: { where: { voidedAt: null } }, company: { select: { name: true, reminderReplyTo: true, reminderPhone: true, invoiceFooter: true, brands: { where: { isDefault: true }, take: 1, select: { name: true, phone: true, email: true } } } } },
  });
  const email = composeInvoiceEmail(forEmail);
  ok("invoice email has amount, due date and pay link", email.subject.includes("$280.00") && email.text.includes("/pay/") && email.text.startsWith("Hi Bill"));

  // 4. Driver completes the delivery today → monthly cycle starts from today
  await completeJob(session, d2.job.id, completeSchema.parse({}));
  let rental = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
  const month2 = addMonths(today, 1);
  ok("monthly billing starts one month after delivery", rental.nextBillDate?.toISOString().slice(0, 10) === month2, rental.nextBillDate);
  ok("still only one first invoice after delivery", (await firstLines()).length === 1);

  // 5. Billing run: nothing yet today; 7 days before month 2 → rent invoice
  const before = await runBilling(owner, company.id, today);
  ok("billing run today: nothing due yet", (await owner.invoiceLine.count({ where: { rentalId, kind: "RENT" } })) === 0, before);
  const runDay = addDays(month2, -7);
  await runBilling(owner, company.id, runDay);
  const rent = await owner.invoiceLine.findMany({ where: { rentalId, kind: "RENT", voidedAt: null }, include: { invoice: true } });
  ok("month 2 billed 7 days early, due on the anniversary", rent.length === 1 && rent[0].invoice.dueDate.toISOString().slice(0, 10) === month2);
  ok("month 2 is a $185 rental line", rent[0]?.amountCents === 18500 && rent[0]?.taxCategory === "RENTAL");
  await runBilling(owner, company.id, runDay);
  ok("running billing twice doesn't double-bill", (await owner.invoiceLine.count({ where: { rentalId, kind: "RENT", voidedAt: null } })) === 1);
  rental = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
  ok("next bill date moves to month 3", rental.nextBillDate?.toISOString().slice(0, 10) === addMonths(today, 2));

  // 6. Payments
  await recordPayment(session, first[0].invoiceId, paymentSchema.parse({ amount: "280", method: "CHECK", note: "Check #1001" }));
  const paidFirst = await owner.invoice.findUniqueOrThrow({ where: { id: first[0].invoiceId } });
  ok("recording a check marks the first invoice paid", paidFirst.status === "PAID" && paidFirst.paidCents === 28000);
  await throws("a paid invoice can't be voided", () => voidInvoice(session, first[0].invoiceId, null), "already has a payment");
  const outcome = { kind: "paid" as const, invoiceId: rent[0].invoiceId, companyId: company.id, amountCents: 18500, method: "CARD" as const, reference: `pi_smoke_${Date.now()}` };
  ok("online payment recorded", (await applyOutcome(owner, "smoke", outcome)) === "recorded");
  ok("same online payment twice is ignored", (await applyOutcome(owner, "smoke", outcome)) === "already-recorded");
  ok("rent invoice now paid", (await owner.invoice.findUniqueOrThrow({ where: { id: rent[0].invoiceId } })).status === "PAID");
  const pay = await owner.payment.findFirstOrThrow({ where: { invoiceId: rent[0].invoiceId } });
  await throws("payments can never be edited (even by the owner)", () => owner.payment.update({ where: { id: pay.id }, data: { amountCents: 1 } }), "permanent");

  // 7. Storage → redelivery fee on the trip from our yard; cancelling removes it
  const ts = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "TO_STORAGE", date: today }));
  ok("trip into storage has no fee", (await owner.invoiceLine.count({ where: { jobId: ts.job.id } })) === 0);
  await completeJob(session, ts.job.id, completeSchema.parse({}));
  const fs1 = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "FROM_STORAGE", date: tomorrow, deliverTo: "NEW_ADDRESS" }));
  const redel = await owner.invoiceLine.findFirst({ where: { jobId: fs1.job.id, voidedAt: null }, include: { invoice: true } });
  ok("redelivery fee $125 billed as a service", redel?.kind === "REDELIVERY" && redel.amountCents === 12500 && redel.taxCategory === "SERVICE");
  await cancelJob(session, fs1.job.id);
  const redelInv = await owner.invoice.findUniqueOrThrow({ where: { id: redel!.invoiceId } });
  ok("cancelling the trip voids its unpaid redelivery invoice", redelInv.status === "VOID");
  const fs2 = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "FROM_STORAGE", date: today, deliverTo: "NEW_ADDRESS" }));
  await completeJob(session, fs2.job.id, completeSchema.parse({}));

  // 8. Pickup and end-of-rental proration (1–10 days → 1/3, 11–20 → 2/3, 21+ → full)
  const month3 = addMonths(today, 2);
  const credits = () => owner.invoiceLine.findMany({ where: { rentalId, kind: "CREDIT", voidedAt: null } });
  const pickupInv = async (jobId: string) => {
    const l = await owner.invoiceLine.findFirstOrThrow({ where: { jobId, kind: "PICKUP", voidedAt: null } });
    return owner.invoice.findUniqueOrThrow({ where: { id: l.invoiceId } });
  };
  // 8a. Month 2 already paid, pickup 15 days in → 2/3 used → 1/3 credited off the pickup fee
  const pa = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "PICKUP", date: addDays(month2, 15) }));
  const pickupLine = await owner.invoiceLine.findFirst({ where: { jobId: pa.job.id, kind: "PICKUP", voidedAt: null } });
  ok("pickup fee $95 billed", pickupLine?.kind === "PICKUP" && pickupLine.amountCents === 9500);
  let cr = await credits();
  ok("paid month, pickup on day 15 → 1/3 ($61.67) credited", cr.length === 1 && cr[0].amountCents === -6167, cr.map((c) => c.amountCents));
  ok("pickup invoice reduced to $33.33", (await pickupInv(pa.job.id)).totalCents === 3333);
  // 8b. Pickup moved into month 3 → month 2 full again; month 3 billed at 1/3 (not paid yet)
  await rescheduleJob(session, pa.job.id, rescheduleSchema.parse({ date: addDays(month3, 5), durationMinutes: 60 }));
  ok("moving the pickup later removes the credit", (await credits()).length === 0 && (await pickupInv(pa.job.id)).totalCents === 9500);
  await runBilling(owner, company.id, addDays(month3, -7));
  let m3 = await owner.invoiceLine.findFirst({ where: { rentalId, kind: "RENT", voidedAt: null, billingKey: `rent:${rentalId}:${month3}` } });
  ok("unpaid last month, pickup on day 5 → 1/3 charged ($61.67)", m3?.amountCents === 6167 && /1\/3/.test(m3.description), m3 && [m3.amountCents, m3.description]);
  const summary = await finalRentSummary(owner, company.id, rentalId);
  ok("rental page shows 1/3 for the last period", summary?.thirds === 1 && summary.refundDueCents === 0, summary);
  // 8c. Pickup cancelled → month 3 back to full price
  await cancelJob(session, pa.job.id);
  m3 = await owner.invoiceLine.findFirst({ where: { rentalId, kind: "RENT", voidedAt: null, billingKey: `rent:${rentalId}:${month3}` } });
  ok("cancelling the pickup restores the full month", m3?.amountCents === 18500 && !/1\/3/.test(m3.description), m3?.amountCents);
  // 8d. Pickup tomorrow (before month 2 starts): month 3 dropped, paid month 2 fully credited;
  //     credit stops at the pickup invoice's total and the rest shows as a refund due
  //     (tomorrow, so the pickup gets its own invoice rather than joining today's redelivery one)
  const pu = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "PICKUP", date: tomorrow }));
  ok("unpaid month after the pickup is dropped", (await owner.invoiceLine.count({ where: { rentalId, kind: "RENT", voidedAt: null } })) === 1);
  cr = await credits();
  ok("credit capped at the $95 pickup fee", cr.length === 1 && cr[0].amountCents === -9500, cr.map((c) => c.amountCents));
  const zeroInv = await pickupInv(pu.job.id);
  ok("pickup invoice fully covered by the credit counts as paid", zeroInv.totalCents === 0 && zeroInv.status === "PAID", [zeroInv.totalCents, zeroInv.status]);
  const s2 = await finalRentSummary(owner, company.id, rentalId);
  ok("refund due $90 shown (185 paid − 95 credited)", s2?.refundDueCents === 9000, s2);
  await runBilling(owner, company.id, addDays(month3, -1));
  ok("no rent for a month that starts after the pickup", (await owner.invoiceLine.count({ where: { rentalId, kind: "RENT", voidedAt: null } })) === 1);

  // 9. Manual invoice, add/remove charges
  const manualId = await createManualInvoice(session, cust.id, manualInvoiceSchema.parse({ projectId: site.id }), [lineSchema.parse({ description: "Cleaning – heavy staining", amount: "75", kind: "CLEANING" })]);
  await addInvoiceLine(session, manualId, lineSchema.parse({ description: "Damage – dented door", amount: "150", kind: "DAMAGE" }));
  let manual = await owner.invoice.findUniqueOrThrow({ where: { id: manualId }, include: { lines: true } });
  ok("manual invoice totals $225", manual.totalCents === 22500);
  await removeInvoiceLine(session, manualId, manual.lines[0].id);
  manual = await owner.invoice.findUniqueOrThrow({ where: { id: manualId }, include: { lines: true } });
  ok("removing a charge updates the total", manual.totalCents === 15000);
  await voidInvoice(session, manualId, "Smoke test");
  ok("unpaid manual invoice can be voided", (await owner.invoice.findUniqueOrThrow({ where: { id: manualId } })).status === "VOID");

  // ---- clean up ----
  await completeJob(session, pu.job.id, completeSchema.parse({}));
  await owner.invoice.updateMany({ where: { customerId: cust.id, status: "OPEN" }, data: { status: "VOID", voidedAt: new Date(), voidReason: "Smoke test" } });
  await setCustomerArchived(session, cust.id, true);
  const b = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  if (b.status !== "RETIRED") await changeStatus(session, box.id, { toStatus: "RETIRED", note: "Billing smoke test finished" });
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => voidTestInvoices(owner).finally(() => owner.$disconnect()));
