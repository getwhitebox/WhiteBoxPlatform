// =============================================================================
// Trip photos: the driver takes a few pictures at a stop (e.g. the boxes after
// placing them), then the office or driver emails or texts them to the
// customer. Photos are stored privately under <companyId>/jobs/<jobId>/ and
// can't be changed or removed. Every send is logged in `notifications`.
// =============================================================================
import "server-only";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { canReportIssues, requirePermission } from "@/server/permissions";
import { signedPhotoUrls } from "@/server/photo-urls";
import { emailConfigured, sendEmail } from "@/lib/email";
import { MAX_TEXT_PHOTOS, textAccountReady, toE164 } from "@/lib/sms";
import { deliverText, textBlocker } from "@/server/texts";
import { formatAddress, formatPhone } from "@/lib/format";

export const MAX_JOB_PHOTOS = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** Sent photo links stay valid this long, so the email/text service can fetch them. */
const SEND_LINK_SECONDS = 24 * 60 * 60;

/** Twilio refuses a picture text over 5 MB in total; leave a little room for the words. */
const MAX_TEXT_BYTES = 4_800_000;

/** The photos that fit in one text, oldest first. */
export function photosForText<T extends { sizeBytes: number }>(photos: T[]): T[] {
  let total = 0;
  const fits: T[] = [];
  for (const p of photos) {
    if (fits.length === MAX_TEXT_PHOTOS) break;
    if (total + p.sizeBytes > MAX_TEXT_BYTES) continue;
    total += p.sizeBytes;
    fits.push(p);
  }
  return fits;
}

/** The storage folder (after the company) for a trip's photos. */
export const jobPhotoFolder = (jobId: string) => `jobs/${jobId}`;

/**
 * Checks the photo values sent by the form ("path|size"). Paths must be in this
 * company's folder for this trip, as created by the photo picker.
 */
export function parseJobPhotos(raw: FormDataEntryValue[], companyId: string, jobId: string) {
  const pattern = new RegExp(
    `^${companyId}/jobs/${jobId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg$`,
  );
  const photos = raw
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .map((v) => {
      const [path, size] = v.split("|");
      return { path, size: Number(size) };
    });
  if (photos.length > MAX_JOB_PHOTOS) throw new Error(`Up to ${MAX_JOB_PHOTOS} photos per trip.`);
  for (const p of photos) {
    if (!pattern.test(p.path) || !Number.isInteger(p.size) || p.size <= 0 || p.size > MAX_PHOTO_BYTES) {
      throw new Error("A photo couldn't be attached. Please try adding it again.");
    }
  }
  return photos;
}

/** Saves already-checked photos for a trip (inside the caller's transaction). */
export async function saveJobPhotosTx(
  db: Db,
  session: Session,
  job: { id: string; companyId: string },
  photos: { path: string; size: number }[],
) {
  if (photos.length === 0) return;
  const existing = await db.jobPhoto.count({ where: { jobId: job.id } });
  if (existing + photos.length > MAX_JOB_PHOTOS) throw new Error(`Up to ${MAX_JOB_PHOTOS} photos per trip.`);
  await db.jobPhoto.createMany({
    data: photos.map((p) => ({
      companyId: job.companyId,
      jobId: job.id,
      storagePath: p.path,
      contentType: "image/jpeg",
      sizeBytes: p.size,
      uploadedByUserId: session.userId,
    })),
    skipDuplicates: true,
  });
  await audit(db, session, { action: "create", entityType: "JobPhoto", entityId: job.id, after: { count: photos.length } });
}

/** Add photos to a trip after the fact (e.g. the driver forgot at "done"). */
export async function addJobPhotos(session: Session, jobId: string, raw: FormDataEntryValue[]) {
  requirePermission(canReportIssues(session));
  return withUser(session.userId, async (db) => {
    const job = await db.job.findFirst({
      where: { id: jobId, companyId: session.company.id, archivedAt: null, status: { not: "CANCELLED" } },
      select: { id: true, companyId: true, rentalId: true },
    });
    if (!job) throw new Error("Trip not found.");
    const photos = parseJobPhotos(raw, job.companyId, job.id);
    if (photos.length === 0) throw new Error("Choose at least one photo.");
    await saveJobPhotosTx(db, session, job, photos);
    return job.rentalId;
  });
}

/** Photos for several trips (oldest first), with 1-hour viewing links. */
export async function listJobPhotos(session: Session, jobIds: string[]) {
  if (jobIds.length === 0) return new Map<string, { id: string; url: string | null }[]>();
  const rows = await withUser(session.userId, (db) =>
    db.jobPhoto.findMany({
      where: { companyId: session.company.id, jobId: { in: jobIds } },
      orderBy: { createdAt: "asc" },
      select: { id: true, jobId: true, storagePath: true },
    }),
  );
  const urls = await signedPhotoUrls(rows.map((r) => r.storagePath));
  const byJob = new Map<string, { id: string; url: string | null }[]>();
  for (const r of rows) {
    const list = byJob.get(r.jobId) ?? [];
    list.push({ id: r.id, url: urls.get(r.storagePath) ?? null });
    byJob.set(r.jobId, list);
  }
  return byJob;
}

/** Whether the email and text buttons can actually send (settings present). */
export async function photoSendingReady(session: Session) {
  const c = await withUser(session.userId, (db) => db.company.findUniqueOrThrow({ where: { id: session.company.id }, select: { textNumber: true } }));
  return { email: emailConfigured(), text: textAccountReady() && Boolean(c.textNumber) };
}

// ------------------------------------------------------------------ sending ---

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function loadForSending(db: Db, companyId: string, jobId: string) {
  return db.job.findFirst({
    where: { id: jobId, companyId, archivedAt: null },
    include: {
      photos: { orderBy: { createdAt: "asc" }, select: { storagePath: true, sizeBytes: true } },
      container: { select: { unitNumber: true } },
      rental: { select: { location: true } },
      project: {
        select: {
          siteAddressLine1: true, siteAddressLine2: true, siteCity: true, siteState: true, sitePostalCode: true,
          newAddressLine1: true, newAddressLine2: true, newCity: true, newState: true, newPostalCode: true,
          customer: { select: { id: true, firstName: true, displayName: true, email: true, phone: true, textsOk: true, textsStoppedAt: true } },
        },
      },
      company: {
        select: {
          name: true, reminderReplyTo: true, reminderPhone: true, textNumber: true,
          brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true, email: true } },
        },
      },
    },
  });
}
type SendJob = NonNullable<Awaited<ReturnType<typeof loadForSending>>>;

/** The message that goes with the photos. Exported for previews and tests. */
export function composePhotoMessage(j: SendJob) {
  const brand = j.company.brands[0]?.name ?? j.company.name;
  const phone = j.company.reminderPhone ?? j.company.brands[0]?.phone;
  const name = j.project?.customer.firstName || j.project?.customer.displayName || "there";
  const p = j.project;
  const site = formatAddress({ line1: p?.siteAddressLine1, city: p?.siteCity, state: p?.siteState });
  const fresh = formatAddress({ line1: p?.newAddressLine1, city: p?.newCity, state: p?.newState });
  const address =
    (j.type === "FROM_STORAGE" ? (j.deliverTo === "SITE" ? site : fresh)
      : (j.type === "PICKUP" || j.type === "TO_STORAGE") && j.rental?.location === "NEW_ADDRESS" ? fresh
      : site) || "your site";
  const delivered = j.type === "DELIVERY" || j.type === "FROM_STORAGE";
  const what = delivered
    ? `Your storage container has been delivered to ${address}. Here are photos of where we placed it.`
    : `We've picked up your storage container from ${address}. Here are photos from the visit.`;
  const contact = phone ? `Questions? Reply to this email or call ${formatPhone(phone)}.` : "Questions? Just reply to this email.";

  const subject = delivered ? `Your ${brand} container has been delivered` : `Photos from your ${brand} pickup`;
  const lines = [`Hi ${name},`, what, contact, `Thank you,\n${brand}`];
  const text = lines.join("\n\n");
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#18181b;max-width:560px">${lines
    .map((l) => `<p>${escape(l).replace(/\n/g, "<br>")}</p>`)
    .join("")}<p style="color:#71717a;font-size:13px">The photos are attached to this email.</p></div>`;
  // Texts: short, brand first, and the opt-out words US carriers expect.
  const sms = `${brand}: Hi ${name}, ${what.charAt(0).toLowerCase()}${what.slice(1)}${phone ? ` Questions? Call ${formatPhone(phone)}.` : ""} Reply STOP to opt out.`;
  return { subject, text, html, sms, brand, replyTo: j.company.reminderReplyTo ?? j.company.brands[0]?.email ?? null };
}

export type PhotoChannel = "EMAIL" | "SMS";

/**
 * Emails or texts a trip's photos to the customer and logs the attempt.
 * Throws only for problems the person can fix (shown on the button).
 */
export async function sendJobPhotos(session: Session, jobId: string, channel: PhotoChannel) {
  requirePermission(canReportIssues(session));
  const companyId = session.company.id;

  const j = await withUser(session.userId, (db) => loadForSending(db, companyId, jobId));
  if (!j) throw new Error("Trip not found.");
  if (j.photos.length === 0) throw new Error("Add at least one photo first.");
  const customer = j.project?.customer;
  if (!customer) throw new Error("This trip has no customer to send to.");

  const recipient = channel === "EMAIL" ? customer.email : customer.phone;
  if (!recipient) throw new Error(channel === "EMAIL" ? "The customer has no email address." : "The customer has no phone number.");
  if (channel === "EMAIL" && !emailConfigured()) throw new Error("Email sending isn't set up yet.");
  if (channel === "SMS") {
    if (!textAccountReady() || !j.company.textNumber) throw new Error("Texting isn't set up yet.");
    const blocker = textBlocker(customer);
    if (blocker) throw new Error(blocker);
  }

  const chosen = channel === "SMS" ? photosForText(j.photos) : j.photos;
  if (chosen.length === 0) throw new Error("These photos are too big to text. Please email them instead.");
  const paths = chosen.map((p) => p.storagePath);
  const urls = await signedPhotoUrls(paths, SEND_LINK_SECONDS);
  const links = paths.map((p) => urls.get(p)).filter((u): u is string => Boolean(u));
  if (links.length === 0) throw new Error("The photos couldn't be prepared for sending. Please try again.");

  const msg = composePhotoMessage(j);
  const unit = j.container?.unitNumber ?? "container";
  const result =
    channel === "EMAIL"
      ? await sendEmail({
          to: recipient,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
          replyTo: msg.replyTo,
          fromName: msg.brand,
          attachments: links.map((url, i) => ({ filename: `${unit}-photo-${i + 1}.jpg`, url })),
        })
      : await withUser(session.userId, (db) =>
          deliverText(db, { companyId, from: j.company.textNumber!, to: toE164(recipient)!, body: msg.sms, mediaUrls: links, customerId: customer.id, userId: session.userId }),
        );

  const shown = channel === "SMS" ? formatPhone(recipient) : recipient;
  await withUser(session.userId, (db) =>
    db.notification.create({
      data: {
        companyId,
        jobId,
        kind: "PHOTOS",
        channel,
        status: result.status,
        recipient: shown,
        subject: channel === "EMAIL" ? msg.subject : `${links.length} photo${links.length === 1 ? "" : "s"}`,
        ...(result.status === "SENT" ? { providerId: result.id } : { reason: result.reason }),
      },
    }),
  );
  if (result.status !== "SENT") throw new Error(`The photos couldn't be sent: ${result.reason}`);
  return { recipient: shown, count: links.length, total: j.photos.length };
}
