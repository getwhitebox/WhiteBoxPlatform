// Smoke test for Phase 7 scheduling logic against DEV.
// Run: npx tsx --conditions=react-server scripts/smoke-jobs.ts
// Uses test box ZZ999 and a "TEST – Schedule smoke" customer; tidies up after.
import "dotenv/config";
import { voidTestInvoices } from "./test-cleanup";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { changeStatus } from "../src/server/containers";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createJobSite, jobSiteSchema } from "../src/server/job-sites";
import { createRentals, newRentalSchema, todayIn } from "../src/server/rentals";
import {
  cancelJob, completeJob, getScheduleSettings, jobTypesFor, listDay, markOnMyWay, moveStop,
  insideCheckSchema, recordInsideCheck, rescheduleJob, scheduleJob, scheduleSchema,
} from "../src/server/jobs";
import { addJobPhotos, sendJobPhotos } from "../src/server/job-photos";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) process.exitCode = 1; };
async function refused(label: string, fn: () => Promise<unknown>, pattern: RegExp) {
  try { await fn(); ok(label, false); } catch (e) { ok(label, pattern.test((e as Error).message)); }
}

const sj = async (...a: Parameters<typeof scheduleJob>) => (await scheduleJob(...a)).job;

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const today = todayIn(company.timeZone);
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (box.status !== "AVAILABLE") await changeStatus(session, box.id, { toStatus: "AVAILABLE", note: "Schedule smoke test" });

  const settings = await getScheduleSettings(session);
  ok("default settings: ±30 min, Mon–Sat", settings.windowMinutes === 30 && Object.keys(settings.hours).sort().join() === "1,2,3,4,5,6");

  const cust = await createCustomer(session, customerSchema.parse({ businessName: "TEST – Schedule smoke" }));
  const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ name: "2 Smoke St", status: "ACTIVE", siteAddressLine1: "2 Smoke St", siteCity: "St George", newAddressLine1: "8 New Rd" }));
  const [rentalId] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY" }));

  ok("reserved box offers only a delivery", jobTypesFor({ status: "RESERVED", location: "SITE" }).join() === "DELIVERY");
  await refused("can't schedule a pickup for a reserved box", () => scheduleJob(session, rentalId, scheduleSchema.parse({ type: "PICKUP", date: today })), /doesn't fit/);

  const delivery = await sj(session, rentalId, scheduleSchema.parse({ type: "DELIVERY", date: today, plannedTime: "10:00" }));
  ok("delivery uses company window and duration", delivery.windowMinutes === 30 && delivery.durationMinutes === 60);
  await refused("one open trip per box at a time", () => scheduleJob(session, rentalId, scheduleSchema.parse({ type: "DELIVERY", date: today })), /already has a trip/);

  await rescheduleJob(session, delivery.id, { date: today, plannedTime: "11:30", durationMinutes: 75, notes: "Back gate" });
  await markOnMyWay(session, delivery.id);
  let j = await owner.job.findUniqueOrThrow({ where: { id: delivery.id } });
  ok("on my way recorded", j.status === "EN_ROUTE" && j.onMyWayAt !== null && j.plannedTime === "11:30");

  // Safety: nobody inside the box
  const plain = { cleanliness: null, note: null };
  await refused("can't finish a trip without the inside check", () => completeJob(session, delivery.id, plain), /inside check/);
  await refused("an empty box can't be confirmed by the customer", () => recordInsideCheck(session, delivery.id, { method: "CUSTOMER_CONFIRMED", confirmedBy: "Pat" }), /look inside it yourself/);
  ok("a customer's confirmation needs a name", !insideCheckSchema.safeParse({ method: "CUSTOMER_CONFIRMED", confirmedBy: " " }).success);
  await owner.insideCheck.create({ data: { companyId: company.id, jobId: delivery.id, method: "LOOKED_INSIDE", checkedByUserId: admin.id, createdAt: new Date(Date.now() - 26 * 3600_000) } });
  await refused("yesterday's check doesn't count", () => completeJob(session, delivery.id, plain), /inside check/);
  await recordInsideCheck(session, delivery.id, { method: "LOOKED_INSIDE", confirmedBy: null });

  // Trip photos (records only; no image files are uploaded here).
  const photo = () => `${company.id}/jobs/${delivery.id}/${crypto.randomUUID()}.jpg|120000`;
  await refused("photos from another trip are refused", () => completeJob(session, delivery.id, { cleanliness: "CLEAN", note: null }, [`${company.id}/jobs/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg|1000`]), /photo/);
  await completeJob(session, delivery.id, { cleanliness: "CLEAN", note: null }, [photo(), photo()]);
  await addJobPhotos(session, delivery.id, [photo()]);
  ok("photos saved with the trip (2 + 1 added later)", (await owner.jobPhoto.count({ where: { jobId: delivery.id } })) === 3);
  await refused("no more than 10 photos per trip", () => addJobPhotos(session, delivery.id, Array.from({ length: 8 }, photo)), /Up to 10 photos/);
  await refused("can't email photos without an email address", () => sendJobPhotos(session, delivery.id, "EMAIL"), /no email address/);
  await refused("can't text photos without a phone number", () => sendJobPhotos(session, delivery.id, "SMS"), /no phone number/);
  let c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  j = await owner.job.findUniqueOrThrow({ where: { id: delivery.id } });
  ok("completing delivery puts box On rent at the site", c.status === "ON_RENT" && c.currentProjectId === site.id && j.status === "COMPLETED");
  const linked = await owner.containerEvent.count({ where: { jobId: delivery.id } });
  ok("history entries are linked to the trip", linked >= 2);

  const toStorage = await sj(session, rentalId, scheduleSchema.parse({ type: "TO_STORAGE", date: today }));
  await recordInsideCheck(session, toStorage.id, { method: "CUSTOMER_CONFIRMED", confirmedBy: "Pat Smith" });
  await completeJob(session, toStorage.id, { cleanliness: null, note: null });
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("to-storage trip: box In storage at the yard", c.status === "IN_STORAGE" && c.currentLocationId !== null);

  const fromStorage = await sj(session, rentalId, scheduleSchema.parse({ type: "FROM_STORAGE", date: today, deliverTo: "NEW_ADDRESS" }));
  await recordInsideCheck(session, fromStorage.id, { method: "LOOKED_INSIDE", confirmedBy: null });
  await completeJob(session, fromStorage.id, { cleanliness: null, note: null });
  const r = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
  ok("from-storage trip: box at the new address", r.location === "NEW_ADDRESS");

  const pickup = await sj(session, rentalId, scheduleSchema.parse({ type: "PICKUP", date: today }));
  // ordering: add a second trip today for another flow and swap order
  const day1 = await listDay(session, today);
  ok("day view shows who checked", day1.find((d) => d.id === toStorage.id)?.insideChecks[0]?.confirmedBy === "Pat Smith");
  ok("day view lists today's trips", day1.some((d) => d.id === pickup.id));
  const idx = day1.findIndex((d) => d.id === pickup.id);
  if (idx > 0) {
    await moveStop(session, pickup.id, "up");
    const day2 = await listDay(session, today);
    ok("moving a stop up changes the order", day2.findIndex((d) => d.id === pickup.id) === idx - 1);
  }
  await recordInsideCheck(session, pickup.id, { method: "LOOKED_INSIDE", confirmedBy: null });
  await completeJob(session, pickup.id, { cleanliness: "NEEDS_SWEEP", note: null });
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("pickup trip: box Available, rental Ended", c.status === "AVAILABLE" && (await owner.rental.findUniqueOrThrow({ where: { id: rentalId } })).status === "ENDED");

  // cancel flow
  const [r2] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY" }));
  const d2 = await sj(session, r2, scheduleSchema.parse({ type: "DELIVERY", date: today }));
  await cancelJob(session, d2.id);
  await refused("can't complete a cancelled trip", () => completeJob(session, d2.id, { cleanliness: null, note: null }), /already completed or cancelled/);
  const { cancelReservation } = await import("../src/server/rentals");
  await cancelReservation(session, r2, "Smoke test");

  await setCustomerArchived(session, cust.id, true);
  await changeStatus(session, box.id, { toStatus: "RETIRED", note: "Schedule smoke test finished" });
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => voidTestInvoices(owner).finally(() => owner.$disconnect()));
