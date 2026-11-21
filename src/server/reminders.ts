// =============================================================================
// Customer reminders for scheduled trips.
//   DAY_BEFORE – sent automatically each afternoon for the next day's trips
//   ON_MY_WAY  – sent when the driver taps "On my way"
// Every attempt is logged in `notifications` (sent / failed / skipped + why).
// =============================================================================
import "server-only";
import { z } from "zod";
import { audit } from "@/server/audit";
import { optionalEmail, optionalText } from "@/server/forms";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { emailConfigured, sendEmail } from "@/lib/email";
import { formatAddress, formatPhone } from "@/lib/format";
import { DOOR_FACING_LABELS, arrivalWindow } from "@/lib/labels";
import { canEditCustomers, requirePermission } from "@/server/permissions";
import type { NotificationKind } from "@/generated/prisma/client";

const TRIP_WORDS: Record<string, { tomorrow: string; noun: string }> = {
  DELIVERY: { tomorrow: "deliver your storage container to", noun: "delivery" },
  FROM_STORAGE: { tomorrow: "deliver your storage container to", noun: "delivery" },
  TO_STORAGE: { tomorrow: "pick up your storage container (to keep in our storage yard) from", noun: "pickup" },
  PICKUP: { tomorrow: "pick up your storage container from", noun: "pickup" },
};

async function loadJob(db: Db, companyId: string, jobId: string) {
  return db.job.findFirst({
    where: { id: jobId, companyId },
    include: {
      rental: { select: { doorFacing: true, location: true } },
      project: {
        select: {
          siteAddressLine1: true, siteAddressLine2: true, siteCity: true, siteState: true, sitePostalCode: true,
          newAddressLine1: true, newAddressLine2: true, newCity: true, newState: true, newPostalCode: true,
          doorFacing: true,
          customer: { select: { firstName: true, displayName: true, email: true, remindersOff: true } },
        },
      },
      company: {
        select: {
          name: true, timeZone: true, remindDayBefore: true, remindOnMyWay: true, reminderReplyTo: true, reminderPhone: true,
          brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true, email: true } },
        },
      },
    },
  });
}
type LoadedJob = NonNullable<Awaited<ReturnType<typeof loadJob>>>;

/** The address the customer cares about for this trip. */
function tripAddress(j: LoadedJob) {
  const p = j.project;
  const site = formatAddress({ line1: p?.siteAddressLine1, line2: p?.siteAddressLine2, city: p?.siteCity, state: p?.siteState, postalCode: p?.sitePostalCode });
  const fresh = formatAddress({ line1: p?.newAddressLine1, line2: p?.newAddressLine2, city: p?.newCity, state: p?.newState, postalCode: p?.newPostalCode });
  if (j.type === "FROM_STORAGE") return j.deliverTo === "SITE" ? site : fresh;
  if ((j.type === "PICKUP" || j.type === "TO_STORAGE") && j.rental?.location === "NEW_ADDRESS") return fresh;
  return site;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Builds the reminder email. Exported for previews and tests. */
export function composeReminder(j: LoadedJob, kind: NotificationKind) {
  const brand = j.company.brands[0]?.name ?? j.company.name;
  const phone = j.company.reminderPhone ?? j.company.brands[0]?.phone;
  const name = j.project?.customer.firstName || j.project?.customer.displayName || "there";
  const words = TRIP_WORDS[j.type] ?? { tomorrow: "visit", noun: "visit" };
  const address = tripAddress(j) || "your job site";
  const window = arrivalWindow(j.plannedTime, j.windowMinutes);
  const day = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(j.scheduledDate);
  const door = j.rental?.doorFacing ?? j.project?.doorFacing;
  const contact = phone ? `Reply to this email or call ${formatPhone(phone)}.` : "Just reply to this email.";

  let subject: string;
  let lines: string[];
  if (kind === "DAY_BEFORE") {
    subject = `Reminder: your ${brand} ${words.noun} is tomorrow${j.plannedTime ? `, ${window}` : ""}`;
    lines = [
      `Hi ${name},`,
      `This is a reminder from ${brand}. Tomorrow, ${day}, we'll ${words.tomorrow} ${address}.`,
      j.plannedTime ? `Arrival window: ${window}.` : "We'll be there during the day.",
      ...(words.noun === "delivery" && door ? [`The doors will face ${DOOR_FACING_LABELS[door].toLowerCase().replace(" (see placement notes)", "")}.`] : []),
      words.noun === "delivery"
        ? "Please make sure the spot is clear and any gate is unlocked."
        : "Please make sure the container is closed and the area in front of the doors is clear.",
      `Need to change the time or have a question? ${contact}`,
      `Thank you,\n${brand}`,
    ];
  } else {
    subject = `${brand} is on the way`;
    lines = [
      `Hi ${name},`,
      `Our driver is on the way to ${address} and should arrive in about 30 minutes.`,
      `Questions? ${contact}`,
      `Thank you,\n${brand}`,
    ];
  }
  const text = lines.join("\n\n");
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#18181b;max-width:560px">${lines
    .map((l) => `<p>${escape(l).replace(/\n/g, "<br>")}</p>`)
    .join("")}</div>`;
  return { subject, text, html, brand, replyTo: j.company.reminderReplyTo ?? j.company.brands[0]?.email ?? null };
}

/**
 * Sends one reminder (if appropriate) and logs the result. Works with either a
 * signed-in person's connection or the system connection (daily job).
 */
export async function sendReminder(db: Db, companyId: string, jobId: string, kind: NotificationKind) {
  const j = await loadJob(db, companyId, jobId);
  if (!j || j.archivedAt || j.status === "CANCELLED" || j.status === "COMPLETED") return "skipped";

  const log = (status: "SENT" | "FAILED" | "SKIPPED", extra: { recipient?: string | null; subject?: string; reason?: string; providerId?: string }) =>
    db.notification.create({ data: { companyId, jobId, kind, channel: "EMAIL", status, ...extra } });

  // Don't send the same reminder twice for the same version of the trip.
  const already = await db.notification.findFirst({
    where: { jobId, kind, status: "SENT", createdAt: { gte: kind === "ON_MY_WAY" ? (j.onMyWayAt ?? j.updatedAt) : j.updatedAt } },
  });
  if (already) return "already-sent";

  const enabled = kind === "DAY_BEFORE" ? j.company.remindDayBefore : j.company.remindOnMyWay;
  const customer = j.project?.customer;
  if (!enabled) return "off"; // turned off for the company: nothing to log
  if (!customer) {
    await log("SKIPPED", { reason: "No customer on this trip." });
    return "skipped";
  }
  if (customer.remindersOff) {
    await log("SKIPPED", { reason: "Customer has reminders turned off." });
    return "skipped";
  }
  if (!customer.email) {
    await log("SKIPPED", { reason: "Customer has no email address." });
    return "skipped";
  }
  if (!emailConfigured()) {
    await log("SKIPPED", { recipient: customer.email, reason: "Email sending isn't set up yet." });
    return "skipped";
  }

  const msg = composeReminder(j, kind);
  const result = await sendEmail({ to: customer.email, subject: msg.subject, text: msg.text, html: msg.html, replyTo: msg.replyTo, fromName: msg.brand });
  if (result.status === "SENT") {
    await log("SENT", { recipient: customer.email, subject: msg.subject, providerId: result.id });
    return "sent";
  }
  await log(result.status, { recipient: customer.email, subject: msg.subject, reason: result.reason });
  return result.status === "FAILED" ? "failed" : "skipped";
}

/** Day-before reminders for all of one company's trips on `dateIso`. */
export async function sendDayBeforeForCompany(db: Db, companyId: string, dateIso: string) {
  const jobs = await db.job.findMany({
    where: { companyId, archivedAt: null, status: { in: ["SCHEDULED", "EN_ROUTE"] }, scheduledDate: new Date(`${dateIso}T00:00:00Z`) },
    select: { id: true },
  });
  const counts: Record<string, number> = {};
  for (const j of jobs) {
    const r = await sendReminder(db, companyId, j.id, "DAY_BEFORE");
    counts[r] = (counts[r] ?? 0) + 1;
  }
  return { trips: jobs.length, ...counts };
}

/** Office button: send tomorrow's reminders now (only ones not already sent). */
export async function sendDayBeforeNow(session: Session, dateIso: string) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, (db) => sendDayBeforeForCompany(db, session.company.id, dateIso));
}

/** After "On my way" is saved. Never throws: a failed email mustn't undo the tap. */
export async function sendOnMyWay(session: Session, jobId: string) {
  try {
    return await withUser(session.userId, (db) => sendReminder(db, session.company.id, jobId, "ON_MY_WAY"));
  } catch (e) {
    console.error("On-my-way reminder failed:", e);
    return "failed";
  }
}

/** Reminder history for trips on a day (for the schedule). */
export async function listNotificationsForJobs(session: Session, jobIds: string[]) {
  if (jobIds.length === 0) return [];
  return withUser(session.userId, (db) =>
    db.notification.findMany({
      where: { companyId: session.company.id, jobId: { in: jobIds } },
      orderBy: { createdAt: "desc" },
      select: { jobId: true, kind: true, status: true, reason: true, createdAt: true, recipient: true },
    }),
  );
}

// ---------------------------------------------------------------- settings ---


export async function getReminderSettings(session: Session) {
  return withUser(session.userId, async (db) => {
    const c = await db.company.findUniqueOrThrow({
      where: { id: session.company.id },
      select: { remindDayBefore: true, remindOnMyWay: true, reminderReplyTo: true, reminderPhone: true },
    });
    return { ...c, emailReady: emailConfigured() };
  });
}

const checkbox = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "true");

export const reminderSettingsSchema = z.object({
  remindDayBefore: checkbox,
  remindOnMyWay: checkbox,
  reminderReplyTo: optionalEmail,
  reminderPhone: optionalText(40),
});

export async function saveReminderSettings(session: Session, input: z.infer<typeof reminderSettingsSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    await db.company.update({
      where: { id: session.company.id },
      data: { ...input, reminderPhone: input.reminderPhone ? formatPhone(input.reminderPhone) : null },
    });
    await audit(db, session, { action: "update", entityType: "ReminderSettings", entityId: session.company.id, after: input });
  });
}
