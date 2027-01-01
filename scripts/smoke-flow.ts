// Checks the "less typing" helpers and the book-a-box flow against DEV.
// Run: npx tsx --conditions=react-server scripts/smoke-flow.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { voidTestInvoices } from "./test-cleanup";
import { PrismaClient } from "../src/generated/prisma/client";
import { KNOWN_PLACES, rankPlaces, withCity, withZip, zipWarning } from "../src/lib/places";
import type { Session } from "../src/lib/session";
import { changeStatus } from "../src/server/containers";
import { createCustomer, customerSchema, findSameCustomer, listCategories, setCustomerArchived } from "../src/server/customers";
import { createJobSite, getNextSteps, jobSiteSchema } from "../src/server/job-sites";
import { cancelJob, getComingDays, scheduleJob, scheduleSchema } from "../src/server/jobs";
import { getPlaces } from "../src/server/places";
import { cancelReservation, createRentals, getYards, newRentalSchema } from "../src/server/rentals";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) process.exitCode = 1; };

async function main() {
  const blank = { line1: "", line2: "", city: "", state: "UT", postalCode: "" };
  const P = KNOWN_PLACES;
  ok("a city with one ZIP fills it in", withCity(blank, "Ivins", P, false).postalCode === "84738");
  ok("a city with several ZIPs leaves it to choose", withCity(blank, "St George", P, false).postalCode === "");
  ok("other spellings of St George work", ["saint george", "St. George"].every((c) => withCity(blank, c, P, false).state === "UT") && zipWarning({ ...blank, city: "Saint George", postalCode: "84770" }, P) === null);
  ok("a ZIP someone typed is kept", withCity({ ...blank, postalCode: "84790" }, "Ivins", P, false).postalCode === "84790");
  ok("a filled-in ZIP follows the city", withCity({ ...blank, city: "Ivins", postalCode: "84738" }, "Hurricane", P, true).postalCode === "84737");
  ok("the state follows the city", withCity(blank, "Mesquite", P, false).state === "NV");
  ok("a ZIP fills in the city", withZip(blank, "84765", P).city === "Santa Clara");
  ok("a ZIP never replaces a typed city", withZip({ ...blank, city: "Leeds" }, "84765", P).city === "Leeds");
  ok("Orem with 84003 gets a warning", /American Fork/.test(zipWarning({ ...blank, city: "orem", postalCode: "84003" }, P) ?? ""));
  ok("most used city first, new cities learned after two uses", (() => { const r = rankPlaces([{ city: "Hurricane", state: "UT", zip: null, n: 9 }, { city: "Boise", state: "ID", zip: "83702", n: 2 }, { city: "Typo", state: "UT", zip: null, n: 1 }]); return r[0].city === "Hurricane" && r[1].city === "Boise" && r[1].zips[0] === "83702" && !r.some((p) => p.city === "Typo"); })());

  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;

  ok("places load for the company", (await getPlaces(session)).length >= P.length);
  const cats = await listCategories(session);
  const used = await owner.customer.groupBy({ by: ["categoryId"], where: { companyId: company.id, categoryId: { in: cats.map((c) => c.id) } }, _count: { _all: true } });
  const n = (id?: string) => used.find((u) => u.categoryId === id)?._count._all ?? 0;
  ok("most used category is offered first", cats.every((c, i) => i === 0 || n(cats[i - 1].id) >= n(c.id)));
  ok("the yard with the most boxes is the default", (await getYards(session))[0].name === "St George Yard");
  const coming = await getComingDays(session);
  ok("next working day is after today and open", !coming.days[coming.nextWorkDay].closed && coming.nextWorkDay > Object.keys(coming.days)[0]);

  const unique = "435" + String(Date.now()).slice(-7);
  const cust = await createCustomer(session, customerSchema.parse({ businessName: "TEST – Flow smoke", phone: unique }));
  ok("same phone in another format is recognised", (await findSameCustomer(session, { phone: `(${unique.slice(0, 3)}) ${unique.slice(3, 6)}-${unique.slice(6)}`, email: null }))?.id === cust.id);
  ok("no phone or email: no match", (await findSameCustomer(session, { phone: null, email: null })) === null);
  ok("a job site needs an address or a name", !jobSiteSchema.safeParse({ status: "QUOTE", siteCity: "Ivins" }).success);
  const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ status: "QUOTE", siteAddressLine1: "5 Flow St", siteCity: "Ivins" }));
  ok("the address becomes the job site name", site.name === "5 Flow St");

  let steps = await getNextSteps(session, site.id);
  ok("a new job site starts at 0 done", steps.length === 5 && steps.every((s) => !s.done) && Boolean(steps[0].href));
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (box.status !== "AVAILABLE") await changeStatus(session, box.id, { toStatus: "AVAILABLE", note: "Flow smoke test" });
  const [rentalId] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY", plannedStartDate: coming.nextWorkDay }));
  steps = await getNextSteps(session, site.id);
  ok("after reserving: next is the delivery", steps[0].done && !steps[1].done && steps[1].href === `/rentals/${rentalId}`);
  const { job } = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "DELIVERY", date: coming.nextWorkDay }));
  steps = await getNextSteps(session, site.id);
  ok("after scheduling: delivery done, contract and invoice next", steps[1].done && !steps[3].done && /^Send invoice/.test(steps[4].label));

  await cancelJob(session, job.id);
  await cancelReservation(session, rentalId, "Smoke test");
  await voidTestInvoices(owner);
  await setCustomerArchived(session, cust.id, true);
  await changeStatus(session, box.id, { toStatus: "RETIRED", note: "Flow smoke test finished" });
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => owner.$disconnect());
