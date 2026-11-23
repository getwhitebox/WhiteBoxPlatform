// Smoke test: moving boxes between yards (DEV).
// Run: npx tsx --conditions=react-server scripts/smoke-move-yard.ts
// Uses box ZZ999 and a "TEST – Move Yard" (retired at the end; history keeps it).
import "dotenv/config";
import { voidTestInvoices } from "./test-cleanup";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { changeStatus, moveToYard } from "../src/server/containers";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createJobSite, jobSiteSchema } from "../src/server/job-sites";
import { createRentals, endRental, markDelivered, moveToStorage, newRentalSchema, todayIn } from "../src/server/rentals";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) process.exitCode = 1; };
async function refused(label: string, fn: () => Promise<unknown>, pattern: RegExp) {
  try { await fn(); ok(label, false); } catch (e) { ok(label, pattern.test((e as Error).message)); }
}

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const today = todayIn(company.timeZone);
  const stGeorge = await owner.location.findFirstOrThrow({ where: { companyId: company.id, name: "St George Yard" } });
  let other = await owner.location.findFirst({ where: { companyId: company.id, name: "TEST – Move Yard" } });
  other = other
    ? await owner.location.update({ where: { id: other.id }, data: { archivedAt: null } })
    : await owner.location.create({ data: { companyId: company.id, name: "TEST – Move Yard", type: "YARD" } });
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (box.status !== "AVAILABLE") await changeStatus(session, box.id, { toStatus: "AVAILABLE", note: "Move-yard smoke test" });
  await owner.container.update({ where: { id: box.id }, data: { currentLocationId: stGeorge.id } });

  try {
    await moveToYard(session, box.id, { yardId: other.id, note: null });
    let c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
    ok("available box moves to the other yard", c.currentLocationId === other.id);
    const ev = await owner.containerEvent.findFirst({ where: { containerId: box.id, type: "TRANSFERRED_LOCATION" }, orderBy: { recordedAt: "desc" } });
    ok("history records from and to", ev?.fromLocationId === stGeorge.id && ev?.toLocationId === other.id && (ev?.notes ?? "").includes("St George Yard"));
    await refused("refuses moving to the same yard", () => moveToYard(session, box.id, { yardId: other!.id, note: null }), /already at that yard/);

    // On rent at a customer: not allowed. In storage: allowed, and the rental follows.
    const cust = await createCustomer(session, customerSchema.parse({ businessName: "TEST – Move yard smoke" }));
    const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ name: "3 Smoke St", status: "ACTIVE" }));
    const [rentalId] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY" }));
    await markDelivered(session, rentalId, { date: today, cleanliness: null, note: null });
    await refused("refuses moving a box that's at a customer", () => moveToYard(session, box.id, { yardId: stGeorge.id, note: null }), /customer's site/);
    await moveToStorage(session, rentalId, { date: today, yardId: stGeorge.id, cleanliness: null, note: null });
    await moveToYard(session, box.id, { yardId: other.id, note: "Overflow" });
    c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
    const r = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
    ok("stored box moves, rental's storage yard follows", c.currentLocationId === other.id && r.storageLocationId === other.id && c.status === "IN_STORAGE");
    await endRental(session, rentalId, { date: today, yardId: stGeorge.id, cleanliness: null, note: null });
    await setCustomerArchived(session, cust.id, true);
  } finally {
    await owner.container.update({ where: { id: box.id }, data: { currentLocationId: stGeorge.id } });
    const b = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
    if (b.status !== "RETIRED") await changeStatus(session, box.id, { toStatus: "RETIRED", note: "Move-yard smoke test finished" });
    await owner.location.update({ where: { id: other.id }, data: { archivedAt: new Date() } });
  }
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => voidTestInvoices(owner).finally(() => owner.$disconnect()));
