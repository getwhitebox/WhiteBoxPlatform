// =============================================================================
// Texting customers, both ways. Every text in or out is kept in
// `text_messages`; a conversation is everything to and from one phone number.
//
// Who may be texted:
//   • customers marked "agreed to get texts", or
//   • someone who texted us first (answering them) – personal replies only.
// Nobody who replied STOP is ever texted; only their own START undoes it.
// =============================================================================
import "server-only";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import { systemDb } from "@/lib/system-db";
import type { Session } from "@/lib/session";
import { payLink } from "@/lib/app-url";
import { formatDate, formatMoney, formatPhone } from "@/lib/format";
import { plainText, sendText, textAccountReady, toE164 } from "@/lib/sms";
import { audit } from "@/server/audit";
import { canEditCustomers, requirePermission } from "@/server/permissions";

const STOP_WORDS = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"];
const START_WORDS = ["START", "UNSTOP"];
/** Twilio: "this person replied STOP to your number". */
const CODE_STOPPED = 21610;

type Textable = { phone: string | null; textsOk: boolean; textsStoppedAt: Date | null };

/** Why this customer can't be texted, or null if they can. */
export function textBlocker(c: Textable) {
  if (!c.phone) return "The customer has no phone number.";
  if (!toE164(c.phone)) return "The phone number doesn't look like a US number.";
  if (c.textsStoppedAt) return "This customer replied STOP. They have to text START before you can text them again.";
  if (!c.textsOk) return "This customer hasn't agreed to get texts. Tick the box on their page once they have.";
  return null;
}

/** Sends one text and records it. The caller has already checked permission. */
export async function deliverText(
  db: Db,
  msg: { companyId: string; from: string; to: string; body: string; mediaUrls?: string[]; customerId?: string | null; userId?: string | null },
) {
  const result = await sendText({ to: msg.to, body: msg.body, from: msg.from, mediaUrls: msg.mediaUrls });
  await db.textMessage.create({
    data: {
      companyId: msg.companyId,
      customerId: msg.customerId ?? null,
      direction: "OUT",
      phone: msg.to,
      body: plainText(msg.body),
      mediaCount: msg.mediaUrls?.length ?? 0,
      status: result.status === "SENT" ? "SENT" : "FAILED",
      ...(result.status === "SENT" ? { providerId: result.id } : { reason: result.reason }),
      sentByUserId: msg.userId ?? null,
    },
  });
  if (result.code === CODE_STOPPED) await setStopped(db, msg.companyId, msg.to, new Date());
  return result;
}

/** STOP and START apply to the phone number, so to every customer who has it. */
async function setStopped(db: Db, companyId: string, phone: string, at: Date | null) {
  await db.customer.updateMany({ where: { companyId, phone: formatPhone(phone) }, data: { textsStoppedAt: at } });
}

async function companyNumber(db: Db, companyId: string) {
  const c = await db.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { name: true, textNumber: true, brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true } } },
  });
  if (!textAccountReady() || !c.textNumber) throw new Error("Texting isn't set up yet.");
  return { from: c.textNumber, brand: c.brands[0]?.name ?? c.name };
}

// ----------------------------------------------------------- conversations ---

const messageSelect = { id: true, direction: true, body: true, mediaCount: true, status: true, reason: true, createdAt: true, readAt: true, phone: true } as const;

/** The conversation shown on a customer's page (oldest first). */
export async function getCustomerTexts(session: Session, customer: Textable & { id: string }) {
  if (!canEditCustomers(session)) return null;
  const phone = toE164(customer.phone);
  return withUser(session.userId, async (db) => {
    const company = await db.company.findUniqueOrThrow({ where: { id: session.company.id }, select: { textNumber: true } });
    const messages = await db.textMessage.findMany({
      where: { companyId: session.company.id, OR: [{ customerId: customer.id }, ...(phone ? [{ phone }] : [])] },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: messageSelect,
    });
    const ready = textAccountReady() && Boolean(company.textNumber);
    const wroteToUs = messages.some((m) => m.direction === "IN" && m.phone === phone);
    const blocker = customer.textsOk || !wroteToUs ? textBlocker(customer) : textBlocker({ ...customer, textsOk: true });
    return { messages: messages.reverse(), unreadId: messages.find((m) => m.direction === "IN" && !m.readAt)?.id ?? null, blocker: ready ? blocker : "Texting isn't set up yet." };
  });
}

/** Latest text of every conversation, newest first, with who it is. */
export async function listConversations(session: Session) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, async (db) => {
    const companyId = session.company.id;
    const latest = await db.textMessage.findMany({
      where: { companyId },
      orderBy: [{ phone: "asc" }, { createdAt: "desc" }],
      distinct: ["phone"],
      select: messageSelect,
    });
    const unread = await db.textMessage.groupBy({ by: ["phone"], where: { companyId, direction: "IN", readAt: null }, _count: true });
    const customers = await db.customer.findMany({
      where: { companyId, phone: { in: latest.map((m) => formatPhone(m.phone)) } },
      orderBy: [{ archivedAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
      select: { id: true, displayName: true, phone: true },
    });
    // Later entries win: active and newest customers last.
    const byPhone = new Map(customers.map((c) => [c.phone, c]));
    const unreadBy = new Map(unread.map((u) => [u.phone, u._count]));
    return latest
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 100)
      .map((m) => ({ ...m, customer: byPhone.get(formatPhone(m.phone)) ?? null, unread: unreadBy.get(m.phone) ?? 0 }));
  });
}

/** What's still missing before texts can be sent, or null when ready. */
export async function textingSetup(session: Session) {
  requirePermission(canEditCustomers(session));
  if (!textAccountReady()) return "The Twilio account isn't connected yet.";
  const c = await withUser(session.userId, (db) => db.company.findUniqueOrThrow({ where: { id: session.company.id }, select: { textNumber: true } }));
  return c.textNumber ? null : "Texting needs an approved Twilio number. Once you have one, enter it in Settings → Reminders.";
}

/** For the number on the menu. */
export async function countUnreadTexts(session: Session) {
  if (!canEditCustomers(session)) return 0;
  return withUser(session.userId, (db) => db.textMessage.count({ where: { companyId: session.company.id, direction: "IN", readAt: null } }));
}

/** Marks a conversation read, given any message in it. */
export async function markRead(session: Session, messageId: string) {
  requirePermission(canEditCustomers(session));
  await withUser(session.userId, async (db) => {
    const m = await db.textMessage.findFirst({ where: { id: messageId, companyId: session.company.id }, select: { phone: true } });
    if (!m) throw new Error("Text not found.");
    await markPhoneRead(db, session.company.id, m.phone);
  });
}

const markPhoneRead = (db: Db, companyId: string, phone: string) =>
  db.textMessage.updateMany({ where: { companyId, phone, direction: "IN", readAt: null }, data: { readAt: new Date() } });

// ---------------------------------------------------------------- sending ---

export const textSchema = z.object({ body: z.string().trim().min(1, "Type a message.").max(1000, "Please keep texts under 1,000 characters.") });

const failed = (reason: string) => new Error(`The text couldn't be sent: ${reason}`);

/** A text typed on the customer's page. */
export async function textCustomer(session: Session, customerId: string, body: string) {
  requirePermission(canEditCustomers(session));
  const companyId = session.company.id;
  const result = await withUser(session.userId, async (db) => {
    const { from, brand } = await companyNumber(db, companyId);
    const c = await db.customer.findFirst({ where: { id: customerId, companyId }, select: { id: true, phone: true, textsOk: true, textsStoppedAt: true } });
    if (!c) throw new Error("Customer not found.");
    const to = toE164(c.phone);
    const wroteToUs = to ? (await db.textMessage.count({ where: { companyId, phone: to, direction: "IN" } })) > 0 : false;
    const blocker = textBlocker({ ...c, textsOk: c.textsOk || wroteToUs });
    if (blocker) throw new Error(blocker);
    // The first text to a number says who we are and how to stop.
    const first = (await db.textMessage.count({ where: { companyId, phone: to!, direction: "OUT", status: { not: "FAILED" } } })) === 0;
    const r = await deliverText(db, { companyId, from, to: to!, customerId: c.id, userId: session.userId, body: first ? `${brand}: ${body} Reply STOP to opt out.` : body });
    if (r.status === "SENT") await markPhoneRead(db, companyId, to!);
    return r;
  });
  // Thrown after saving, so the failed attempt stays in the conversation.
  if (result.status !== "SENT") throw failed(result.reason);
}

/** Texts the customer their invoice's "view and pay" link. */
export async function textInvoice(session: Session, invoiceId: string) {
  requirePermission(canEditCustomers(session));
  const companyId = session.company.id;
  const result = await withUser(session.userId, async (db) => {
    const { from, brand } = await companyNumber(db, companyId);
    const inv = await db.invoice.findFirst({
      where: { id: invoiceId, companyId },
      select: { number: true, status: true, totalCents: true, paidCents: true, dueDate: true, payToken: true, customer: { select: { id: true, firstName: true, phone: true, textsOk: true, textsStoppedAt: true } } },
    });
    if (!inv) throw new Error("Invoice not found.");
    if (inv.status !== "OPEN") throw new Error("Only an open invoice can be sent.");
    const blocker = textBlocker(inv.customer);
    if (blocker) throw new Error(blocker);
    const to = toE164(inv.customer.phone)!;
    const body = `${brand}: ${inv.customer.firstName ? `Hi ${inv.customer.firstName}, ` : ""}invoice ${inv.number} for ${formatMoney(inv.totalCents - inv.paidCents)} is due ${formatDate(inv.dueDate)}. View and pay: ${payLink(inv.payToken)} Reply STOP to opt out.`;
    const r = await deliverText(db, { companyId, from, to, customerId: inv.customer.id, userId: session.userId, body });
    if (r.status === "SENT") {
      await db.invoice.update({ where: { id: invoiceId }, data: { sentAt: new Date(), sentTo: formatPhone(to) } });
      await audit(db, session, { action: "update", entityType: "Invoice", entityId: invoiceId, after: { textedTo: formatPhone(to) } });
    }
    return r;
  });
  if (result.status !== "SENT") throw failed(result.reason);
}

// --------------------------------------------------------------- incoming ---
// Called only by the webhook routes, after Twilio's signature was checked.
// Nobody is signed in, so these use the system connection; the company comes
// from the number that was texted.

export async function receiveText(f: Record<string, string>) {
  const phone = toE164(f.From);
  const ours = toE164(f.To);
  if (!phone || !ours || !f.MessageSid) return "ignored";
  const db = systemDb();
  const company = await db.company.findUnique({ where: { textNumber: ours }, select: { id: true } });
  if (!company) return "ignored";
  // Twilio may deliver the same text twice.
  if (await db.textMessage.findUnique({ where: { providerId: f.MessageSid }, select: { id: true } })) return "duplicate";

  const word = (f.Body ?? "").trim().toUpperCase().replace(/[^A-Z]/g, "");
  const stop = f.OptOutType === "STOP" || STOP_WORDS.includes(word);
  const start = f.OptOutType === "START" || START_WORDS.includes(word);

  await db.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { companyId: company.id, phone: formatPhone(phone) },
      orderBy: [{ archivedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
      select: { id: true },
    });
    await tx.textMessage.create({
      data: {
        companyId: company.id, customerId: customer?.id ?? null, direction: "IN", phone, status: "RECEIVED",
        body: (f.Body ?? "").slice(0, 2000), mediaCount: Number(f.NumMedia) || 0, providerId: f.MessageSid,
      },
    });
    if (stop) await setStopped(tx, company.id, phone, new Date());
    else if (start) await setStopped(tx, company.id, phone, null);
  });
  return "recorded";
}

/** Delivery news for a text we sent. */
export async function updateTextStatus(f: Record<string, string>) {
  const status = f.MessageStatus === "delivered" ? "DELIVERED" : f.MessageStatus === "failed" || f.MessageStatus === "undelivered" ? "FAILED" : null;
  if (!status || !f.MessageSid) return;
  await systemDb().textMessage.updateMany({
    where: { providerId: f.MessageSid, direction: "OUT" },
    data: { status, reason: status === "FAILED" ? `Not delivered by the phone carrier${f.ErrorCode ? ` (code ${f.ErrorCode})` : ""}.` : null },
  });
}
