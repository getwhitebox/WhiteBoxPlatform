// Smoke test for Phase 6 rental logic against DEV.
// Run: npx tsx --conditions=react-server scripts/smoke-rentals.ts
// Uses the test box ZZ999 and a "TEST – Rental smoke" customer, and returns
// everything to available/archived at the end. History stays (permanent).
import "dotenv/config";
import { voidTestInvoices } from "./test-cleanup";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { changeStatus } from "../src/server/containers";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createJobSite, jobSiteSchema } from "../src/server/job-sites";
import {
  cancelReservation, createRentals, deliverFromStorage, endRental, getRentalCounts, listRentals,
  markDelivered, moveToStorage, newRentalSchema, todayIn,
} from "../src/server/rentals";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) process.exitCode = 1; };
async function refused(label: string, fn: () => Promise<unknown>, pattern: RegExp) {
  try { await fn(); ok(label, false); } catch (e) { ok(label, pattern.test((e as Error).message)); }
}

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const yard = await owner.location.findFirstOrThrow({ where: { companyId: company.id } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const today = todayIn(company.timeZone);
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (box.status !== "AVAILABLE") await changeStatus(session, box.id, { toStatus: "AVAILABLE", note: "Rental smoke test" });

  const cust = await createCustomer(session, customerSchema.parse({ businessName: "TEST – Rental smoke" }));
  const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ name: "1 Smoke St", status: "QUOTE", newAddressLine1: "9 New Home Rd", doorFacing: "TOWARD_STREET" }));

  const [rentalId] = await createRentals(session, site.id, newRentalSchema.parse({
    containerIds: [box.id], rate: "$185", ratePeriod: "MONTHLY", deliveryFee: "75", pickupFee: "75",
  }));
  const firstRental = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
  ok("box inherits the job site door direction", firstRental.doorFacing === "TOWARD_STREET");
  let c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("reserving sets box to Reserved", c.status === "RESERVED");
  const s1 = await owner.project.findUniqueOrThrow({ where: { id: site.id } });
  ok("booking makes the quote job site Active", s1.status === "ACTIVE");
  await refused("can't reserve the same box twice", () => createRentals(session, site.id, newRentalSchema.parse({
    containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY",
  })), /no longer available/);

  await markDelivered(session, rentalId, { date: today, cleanliness: "CLEAN", note: null });
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("delivery: box On rent at the job site", c.status === "ON_RENT" && c.currentProjectId === site.id && c.currentLocationId === null);

  await moveToStorage(session, rentalId, { date: today, yardId: yard.id, note: null, cleanliness: null });
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("to storage: box In storage at the yard, still linked to the customer", c.status === "IN_STORAGE" && c.currentLocationId === yard.id && c.currentProjectId === site.id);
  const counts = await getRentalCounts(session);
  ok("rentals counts show one in storage", counts.inStorage >= 1);
  const stored = await listRentals(session, "storage");
  ok("storage list includes it", stored.some((r) => r.id === rentalId));
  await refused("can't 'deliver' (from reserved) twice", () => markDelivered(session, rentalId, { date: today, cleanliness: null, note: null }), /reserved/);

  await deliverFromStorage(session, rentalId, { date: today, to: "NEW_ADDRESS", note: null, cleanliness: null });
  const r = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("from storage: box On rent at the new address", r.location === "NEW_ADDRESS" && c.status === "ON_RENT" && c.currentLocationId === null);

  await endRental(session, rentalId, { date: today, yardId: yard.id, cleanliness: "NEEDS_WASH", note: "Done" });
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  const ended = await owner.rental.findUniqueOrThrow({ where: { id: rentalId } });
  ok("pickup: rental Ended, box Available at the yard", ended.status === "ENDED" && c.status === "AVAILABLE" && c.currentLocationId === yard.id && c.currentProjectId === null);

  const types = (await owner.containerEvent.findMany({ where: { rentalId }, select: { type: true } })).map((e) => e.type);
  ok("history has reserve, deliver, storage, deliver, pickup, 2 inspections",
    ["STATUS_CHANGED", "DELIVERED", "RELOCATED", "PICKED_UP"].every((t) => types.includes(t as never)) && types.filter((t) => t === "INSPECTED").length === 2);

  // Existing rental entered as already delivered, then a cancelled reservation.
  const [existing] = await createRentals(session, site.id, newRentalSchema.parse({
    containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY", alreadyDelivered: "on", deliveredOn: "2026-09-01",
  }));
  const ex = await owner.rental.findUniqueOrThrow({ where: { id: existing } });
  ok("existing rental: Active with the past start date", ex.status === "ACTIVE" && ex.startDate?.toISOString().slice(0, 10) === "2026-09-01");
  await refused("can't cancel a delivered rental", () => cancelReservation(session, existing, null), /Only a reservation/);
  await endRental(session, existing, { date: today, yardId: yard.id, cleanliness: null, note: null });

  const [res] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY" }));
  await cancelReservation(session, res, "Customer changed plans");
  c = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
  ok("cancel: box back to Available", c.status === "AVAILABLE");

  await setCustomerArchived(session, cust.id, true);
  await changeStatus(session, box.id, { toStatus: "RETIRED", note: "Rental smoke test finished" });
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => voidTestInvoices(owner).finally(() => owner.$disconnect()));
