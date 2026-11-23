// Sends ONE sample day-before reminder to the address given, to check email
// sending works and to see what customers receive. Uses made-up trip details.
// Run: npx tsx --conditions=react-server scripts/send-test-reminder.ts you@example.com
import "dotenv/config";
import { sendEmail } from "../src/lib/email";
import { composeReminder } from "../src/server/reminders";

const to = process.argv[2];
if (!to) {
  console.error("Usage: npx tsx --conditions=react-server scripts/send-test-reminder.ts <email>");
  process.exit(1);
}

const tomorrow = new Date();
tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
const sample = {
  type: "DELIVERY",
  deliverTo: null,
  plannedTime: "10:00",
  windowMinutes: 30,
  scheduledDate: new Date(`${tomorrow.toISOString().slice(0, 10)}T00:00:00Z`),
  rental: { doorFacing: "TOWARD_STREET", location: "SITE" },
  project: {
    siteAddressLine1: "123 Sample St", siteAddressLine2: null, siteCity: "St George", siteState: "UT", sitePostalCode: "84770",
    newAddressLine1: null, newAddressLine2: null, newCity: null, newState: null, newPostalCode: null,
    doorFacing: "TOWARD_STREET",
    customer: { firstName: "Test", displayName: "Test Customer", email: to, remindersOff: false },
  },
  company: {
    name: "White Box Mobile Storage", timeZone: "America/Denver", remindDayBefore: true, remindOnMyWay: true,
    reminderReplyTo: "getwhitebox@gmail.com", reminderPhone: "(833) 944-8329",
    brands: [{ name: "White Box Mobile Storage", phone: null, email: null }],
  },
} as unknown as Parameters<typeof composeReminder>[0];

(async () => {
  const msg = composeReminder(sample, "DAY_BEFORE");
  const result = await sendEmail({
    to,
    subject: `[TEST] ${msg.subject}`,
    text: msg.text,
    html: msg.html,
    replyTo: msg.replyTo,
    fromName: msg.brand,
  });
  console.log("Result:", result.status, result.status === "SENT" ? "" : (result as { reason: string }).reason);
})();
