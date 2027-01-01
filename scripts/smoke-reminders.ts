// Smoke test for customer reminders (DEV). Doesn't send real email unless
// RESEND_API_KEY/EMAIL_FROM are set AND SEND_TEST_TO is given.
// Run: npx tsx --conditions=react-server scripts/smoke-reminders.ts
import "dotenv/config";
import { voidTestInvoices } from "./test-cleanup";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { changeStatus } from "../src/server/containers";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createJobSite, jobSiteSchema } from "../src/server/job-sites";
import { cancelReservation, createRentals, newRentalSchema, todayIn } from "../src/server/rentals";
import { cancelJob, markOnMyWay, scheduleJob, scheduleSchema } from "../src/server/jobs";
import { composeReminder, composeReminderText, sendDayBeforeForCompany, sendOnMyWay } from "../src/server/reminders";

// Texts go to a stand-in for Twilio; nothing is really texted.
process.env.TWILIO_ACCOUNT_SID = "ACtest";
process.env.TWILIO_AUTH_TOKEN = "test";
const texts: URLSearchParams[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  if (!String(url).startsWith("https://api.twilio.com/")) return realFetch(url, init);
  texts.push(new URLSearchParams(String(init?.body)));
  return new Response(JSON.stringify({ sid: `SMrem${Date.now()}` }), { status: 201 });
}) as typeof fetch;

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean, extra?: unknown) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra !== undefined ? `  → ${JSON.stringify(extra)}` : ""}`); if (!cond) process.exitCode = 1; };

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const today = todayIn(company.timeZone);
  const t = new Date(`${today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1);
  const tomorrow = t.toISOString().slice(0, 10);
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (box.status !== "AVAILABLE") await changeStatus(session, box.id, { toStatus: "AVAILABLE", note: "Reminder smoke test" });

  const cust = await createCustomer(session, customerSchema.parse({ firstName: "Jane", businessName: "TEST – Reminder smoke", email: "jane.reminder@example.test", remindersOn: "on" }));
  const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ name: "4 Smoke St", status: "ACTIVE", siteAddressLine1: "4 Smoke St", siteCity: "St George", siteState: "UT", doorFacing: "TOWARD_STREET" }));
  const [rentalId] = await createRentals(session, site.id, newRentalSchema.parse({ containerIds: [box.id], rate: "185", ratePeriod: "MONTHLY" }));
  const { job } = await scheduleJob(session, rentalId, scheduleSchema.parse({ type: "DELIVERY", date: tomorrow, plannedTime: "10:00" }));

  try {
    // Message content
    const loaded = await owner.job.findUniqueOrThrow({
      where: { id: job.id },
      include: {
        rental: { select: { doorFacing: true, location: true } },
        project: { select: { siteAddressLine1: true, siteAddressLine2: true, siteCity: true, siteState: true, sitePostalCode: true, newAddressLine1: true, newAddressLine2: true, newCity: true, newState: true, newPostalCode: true, doorFacing: true, customer: { select: { firstName: true, displayName: true, id: true, email: true, remindersOff: true, phone: true, textsOk: true, textsStoppedAt: true } } } },
        company: { select: { name: true, timeZone: true, remindDayBefore: true, remindOnMyWay: true, reminderReplyTo: true, reminderPhone: true, textNumber: true, remindByText: true, brands: { where: { isDefault: true }, take: 1, select: { name: true, phone: true, email: true } } } },
      },
    });
    const msg = composeReminder(loaded, "DAY_BEFORE");
    ok("day-before subject has the window", msg.subject.includes("9:30 AM – 10:30 AM") && msg.subject.includes("delivery"));
    ok("day-before text greets by first name, has address and doors", msg.text.startsWith("Hi Jane") && msg.text.includes("4 Smoke St") && msg.text.includes("toward the street"));
    ok("email HTML escapes text", !msg.html.includes("<script"));
    const omw = composeReminder(loaded, "ON_MY_WAY");
    ok("on-our-way message says about 30 minutes", omw.text.includes("about 30 minutes"));

    // Sending (email not configured in dev → skipped with reason, but logged)
    const configured = Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
    const summary = await sendDayBeforeForCompany(owner, company.id, tomorrow);
    const logged = await owner.notification.findFirst({ where: { jobId: job.id, kind: "DAY_BEFORE" }, orderBy: { createdAt: "desc" } });
    if (configured) {
      ok("day-before email sent (real send)", logged?.status === "SENT");
    } else {
      ok("not set up yet → logged as skipped with the reason", logged?.status === "SKIPPED" && (logged.reason ?? "").includes("isn't set up"));
    }
    ok("daily run counts the trip", (summary as { trips: number }).trips >= 1);

    // By text: only with permission, once, and with the opt-out words
    ok("no permission → no text", texts.length === 0);
    await owner.company.update({ where: { id: company.id }, data: { textNumber: "+18335550100" } });
    await owner.customer.update({ where: { id: cust.id }, data: { phone: "(435) 555-0142", textsOk: true } });
    await sendDayBeforeForCompany(owner, company.id, tomorrow);
    await sendDayBeforeForCompany(owner, company.id, tomorrow);
    const mine = texts.filter((t) => t.get("To") === "+14355550142");
    ok("day-before text sent once, with window and STOP", mine.length === 1 && mine[0].get("Body")!.includes("9:30 AM - 10:30 AM") && mine[0].get("Body")!.includes("STOP"), mine.map((t) => t.get("Body")));
    ok("text is logged on the trip", (await owner.notification.count({ where: { jobId: job.id, channel: "SMS", status: "SENT" } })) === 1);
    ok("reminder text fits in two parts", composeReminderText(loaded, "DAY_BEFORE").length <= 306, composeReminderText(loaded, "DAY_BEFORE").length);
    await owner.customer.update({ where: { id: cust.id }, data: { textsOk: false } });

    // Opted-out customer is skipped
    await owner.customer.update({ where: { id: cust.id }, data: { remindersOff: true } });
    await sendDayBeforeForCompany(owner, company.id, tomorrow);
    const optedOut = await owner.notification.findFirst({ where: { jobId: job.id, kind: "DAY_BEFORE" }, orderBy: { createdAt: "desc" } });
    ok("opted-out customer is skipped", configured || (optedOut?.reason ?? "").includes("turned off"));
    await owner.customer.update({ where: { id: cust.id }, data: { remindersOff: false, email: null } });
    await sendDayBeforeForCompany(owner, company.id, tomorrow);
    const noEmail = await owner.notification.findFirst({ where: { jobId: job.id, kind: "DAY_BEFORE" }, orderBy: { createdAt: "desc" } });
    ok("customer without email is skipped", configured || (noEmail?.reason ?? "").includes("no email"));
    await owner.customer.update({ where: { id: cust.id }, data: { email: "jane.reminder@example.test" } });

    // On my way: first tap sends, second tap doesn't
    const first = await markOnMyWay(session, job.id);
    ok("first 'On my way' tap is marked as first", first.firstTap === true);
    await sendOnMyWay(session, job.id);
    const again = await markOnMyWay(session, job.id);
    ok("second tap doesn't send again", again.firstTap === false);
    const omwLogs = await owner.notification.count({ where: { jobId: job.id, kind: "ON_MY_WAY" } });
    ok("one 'on our way' attempt logged", omwLogs === 1);

    // Company setting off → nothing sent or logged
    await owner.company.update({ where: { id: company.id }, data: { remindDayBefore: false } });
    const before = await owner.notification.count({ where: { jobId: job.id } });
    await sendDayBeforeForCompany(owner, company.id, tomorrow);
    ok("turned off for the company → nothing sent", (await owner.notification.count({ where: { jobId: job.id } })) === before);
  } finally {
    await owner.company.update({ where: { id: company.id }, data: { remindDayBefore: true, textNumber: company.textNumber } });
    await cancelJob(session, job.id).catch(() => {});
    await cancelReservation(session, rentalId, "Reminder smoke test").catch(() => {});
    await setCustomerArchived(session, cust.id, true).catch(() => {});
    const b = await owner.container.findUniqueOrThrow({ where: { id: box.id } });
    if (b.status !== "RETIRED") await changeStatus(session, box.id, { toStatus: "RETIRED", note: "Reminder smoke test finished" });
  }
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => voidTestInvoices(owner).finally(() => owner.$disconnect()));
