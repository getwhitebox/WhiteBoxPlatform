// =============================================================================
// Invoices for the office: lists, one invoice, manual charges, sending,
// recording payments, voiding, billing settings. The rules for automatic
// charges live in ./billing.ts.
// =============================================================================
import "server-only";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { audit } from "@/server/audit";
import { optionalDate, optionalText } from "@/server/forms";
import { canEditCustomers, requirePermission } from "@/server/permissions";
import { emailConfigured, sendEmail } from "@/lib/email";
import { formatDate, formatMoney, formatPhone } from "@/lib/format";
import { payLink } from "@/lib/app-url";
import { getPaymentProvider } from "@/lib/payments";
import { money, todayIn } from "@/server/rentals";
import { applyPayment, chargeFirstInvoice, createInvoice, finalRentSummary, isoOf, placeCharges, recalcInvoice, runBilling, type ChargeLine } from "@/server/billing";
import type { InvoiceLineKind, Prisma } from "@/generated/prisma/client";

/** Office staff (not drivers) handle billing. */
export const canBill = canEditCustomers;

// ------------------------------------------------------------------ reads ---

export type InvoiceFilter = "open" | "overdue" | "pending" | "paid" | "void" | "all";

function filterWhere(filter: InvoiceFilter, today: Date): Prisma.InvoiceWhereInput {
  switch (filter) {
    case "open":
      return { status: "OPEN" };
    case "overdue":
      return { status: "OPEN", dueDate: { lt: today }, paymentPendingAt: null };
    case "pending":
      return { status: "OPEN", paymentPendingAt: { not: null } };
    case "paid":
      return { status: "PAID" };
    case "void":
      return { status: "VOID" };
    default:
      return {};
  }
}

const todayDate = (session: Session) => new Date(`${todayIn(session.company.timeZone)}T00:00:00Z`);

export async function listInvoices(session: Session, filter: InvoiceFilter, q?: string) {
  requirePermission(canBill(session));
  const search = q?.trim();
  return withUser(session.userId, (db) =>
    db.invoice.findMany({
      where: {
        companyId: session.company.id,
        ...filterWhere(filter, todayDate(session)),
        ...(search
          ? { OR: [{ number: { contains: search, mode: "insensitive" } }, { customer: { displayName: { contains: search, mode: "insensitive" } } }] }
          : {}),
      },
      orderBy: filter === "paid" || filter === "void" || filter === "all" ? { issueDate: "desc" } : { dueDate: "asc" },
      take: 300,
      include: { customer: { select: { id: true, displayName: true } }, project: { select: { id: true, name: true } } },
    }),
  );
}

export async function invoiceCounts(session: Session) {
  if (!canBill(session)) return null;
  const today = todayDate(session);
  return withUser(session.userId, async (db) => {
    const base = { companyId: session.company.id };
    // One query at a time: they share one transaction.
    const open = await db.invoice.count({ where: { ...base, ...filterWhere("open", today) } });
    const overdue = await db.invoice.count({ where: { ...base, ...filterWhere("overdue", today) } });
    const pending = await db.invoice.count({ where: { ...base, ...filterWhere("pending", today) } });
    const openSum = await db.invoice.aggregate({ where: { ...base, ...filterWhere("open", today) }, _sum: { totalCents: true, paidCents: true } });
    const overdueSum = await db.invoice.aggregate({ where: { ...base, ...filterWhere("overdue", today) }, _sum: { totalCents: true, paidCents: true } });
    return {
      open,
      overdue,
      pending,
      openBalance: (openSum._sum.totalCents ?? 0) - (openSum._sum.paidCents ?? 0),
      overdueBalance: (overdueSum._sum.totalCents ?? 0) - (overdueSum._sum.paidCents ?? 0),
    };
  });
}

export async function getInvoice(session: Session, id: string) {
  requirePermission(canBill(session));
  if (!z.uuid().safeParse(id).success) return null;
  return withUser(session.userId, (db) =>
    db.invoice.findFirst({
      where: { id, companyId: session.company.id },
      include: {
        customer: { select: { id: true, displayName: true, email: true, phone: true } },
        project: { select: { id: true, name: true } },
        lines: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { rental: { select: { id: true } }, taxArea: { select: { name: true } } } },
        payments: { orderBy: { receivedAt: "asc" } },
      },
    }),
  );
}

/** Invoices touching one customer, job site or rental (for those pages). */
export async function listInvoicesFor(session: Session, where: { customerId?: string; projectId?: string; rentalId?: string }) {
  if (!canBill(session)) return [];
  return withUser(session.userId, (db) =>
    db.invoice.findMany({
      where: {
        companyId: session.company.id,
        customerId: where.customerId,
        projectId: where.projectId,
        ...(where.rentalId ? { lines: { some: { rentalId: where.rentalId } } } : {}),
      },
      orderBy: { issueDate: "desc" },
      take: 50,
      select: { id: true, number: true, status: true, issueDate: true, dueDate: true, totalCents: true, paidCents: true, paymentPendingAt: true, sentAt: true },
    }),
  );
}

/** End-of-rental pricing (1/3 – 2/3 – full) and any refund due, for the rental page. */
export async function getFinalRent(session: Session, rentalId: string) {
  if (!canBill(session)) return null;
  return withUser(session.userId, (db) => finalRentSummary(db, session.company.id, rentalId));
}

// --------------------------------------------------------- manual invoices ---

const LINE_KINDS = ["CLEANING", "DAMAGE", "DELIVERY", "REDELIVERY", "PICKUP", "RENT", "OTHER"] as const;

export const lineSchema = z.object({
  description: z.string().trim().min(1, "Describe the charge.").max(300),
  amount: money.refine((v) => v !== null && v > 0, "Enter the amount."),
  kind: z.enum(LINE_KINDS).default("OTHER"),
  taxCategory: z.enum(["SERVICE", "RENTAL"]).default("SERVICE"),
});

export const manualInvoiceSchema = z.object({
  projectId: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .pipe(z.uuid().nullable()),
  dueDate: optionalDate,
  notes: optionalText(1000),
});

/** Reads up to 8 charge rows (description_0, amount_0, …) from a form. */
export function parseLines(values: Record<string, string>) {
  const lines: z.infer<typeof lineSchema>[] = [];
  const errors: Record<string, string[]> = {};
  for (let i = 0; i < 8; i++) {
    if (!values[`description_${i}`] && !values[`amount_${i}`]) continue;
    const r = lineSchema.safeParse({
      description: values[`description_${i}`],
      amount: values[`amount_${i}`],
      kind: values[`kind_${i}`] || undefined,
      taxCategory: values[`taxCategory_${i}`] || undefined,
    });
    if (r.success) lines.push(r.data);
    else for (const issue of r.error.issues) errors[`${String(issue.path[0])}_${i}`] = [issue.message];
  }
  return { lines, errors };
}

/** Customer name and job sites for the "New invoice" form. */
export async function getInvoiceFormOptions(session: Session, customerId: string) {
  requirePermission(canBill(session));
  if (!z.uuid().safeParse(customerId).success) return null;
  return withUser(session.userId, async (db) => {
    const customer = await db.customer.findFirst({ where: { id: customerId, companyId: session.company.id }, select: { id: true, displayName: true } });
    if (!customer) return null;
    const sites = await db.project.findMany({ where: { customerId, companyId: session.company.id, archivedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, name: true } });
    return { customer, sites };
  });
}

const toCharge = (l: z.infer<typeof lineSchema>): ChargeLine => ({
  kind: l.kind as InvoiceLineKind,
  description: l.description,
  unitCents: l.amount!,
  taxCategory: l.taxCategory,
});

export async function createManualInvoice(
  session: Session,
  customerId: string,
  input: z.infer<typeof manualInvoiceSchema>,
  lines: z.infer<typeof lineSchema>[],
) {
  requirePermission(canBill(session));
  if (lines.length === 0) throw new Error("Add at least one charge.");
  return withUser(session.userId, async (db) => {
    const customer = await db.customer.findFirst({ where: { id: customerId, companyId: session.company.id } });
    if (!customer) throw new Error("Customer not found.");
    if (input.projectId) {
      const site = await db.project.count({ where: { id: input.projectId, customerId, companyId: session.company.id } });
      if (!site) throw new Error("That job site doesn't belong to this customer.");
    }
    const today = todayIn(session.company.timeZone);
    const inv = await createInvoice(db, session.company.id, {
      customerId,
      projectId: input.projectId,
      issueDate: today,
      dueDate: input.dueDate ? isoOf(input.dueDate) : today,
      notes: input.notes,
      createdByUserId: session.userId,
      lines: lines.map(toCharge),
    });
    await audit(db, session, { action: "create", entityType: "Invoice", entityId: inv!.id, after: inv });
    return inv!.id;
  });
}

async function loadEditable(db: Db, session: Session, invoiceId: string) {
  const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId: session.company.id } });
  if (!inv) throw new Error("Invoice not found.");
  if (inv.status !== "OPEN" || inv.paidCents > 0 || inv.paymentPendingAt) {
    throw new Error("This invoice already has a payment (or is closed), so it can't be changed. Create a new invoice instead.");
  }
  return inv;
}

export async function addInvoiceLine(session: Session, invoiceId: string, line: z.infer<typeof lineSchema>) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const inv = await loadEditable(db, session, invoiceId);
    const count = await db.invoiceLine.count({ where: { invoiceId } });
    const [tax] = await placeCharges(db, session.company.id, inv.projectId, isoOf(inv.issueDate), [toCharge(line)]);
    await db.invoiceLine.create({
      data: { companyId: inv.companyId, invoiceId, kind: line.kind as InvoiceLineKind, description: line.description, unitCents: line.amount!, amountCents: line.amount!, taxCategory: line.taxCategory, ...tax, sortOrder: count },
    });
    const after = await recalcInvoice(db, session.company.id, invoiceId);
    await audit(db, session, { action: "update", entityType: "Invoice", entityId: invoiceId, before: inv, after });
  });
}

export async function removeInvoiceLine(session: Session, invoiceId: string, lineId: string) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const inv = await loadEditable(db, session, invoiceId);
    const line = await db.invoiceLine.findFirst({ where: { id: lineId, invoiceId, voidedAt: null } });
    if (!line) throw new Error("Charge not found.");
    await db.invoiceLine.update({ where: { id: lineId }, data: { voidedAt: new Date() } });
    const after = await recalcInvoice(db, session.company.id, invoiceId);
    await audit(db, session, { action: "update", entityType: "Invoice", entityId: invoiceId, before: inv, after: { ...after, removedLine: line } });
  });
}

export async function voidInvoice(session: Session, invoiceId: string, reason: string | null) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const inv = await loadEditable(db, session, invoiceId);
    await db.invoiceLine.updateMany({ where: { invoiceId, voidedAt: null }, data: { voidedAt: new Date() } });
    const after = await db.invoice.update({ where: { id: invoiceId }, data: { status: "VOID", voidedAt: new Date(), voidReason: reason ?? "Voided by the office." } });
    await audit(db, session, { action: "update", entityType: "Invoice", entityId: invoiceId, before: inv, after });
  });
}

// ---------------------------------------------------------------- payments ---

export const paymentSchema = z.object({
  amount: money.refine((v) => v !== null && v > 0, "Enter the amount received."),
  method: z.enum(["CASH", "CHECK", "SQUARE", "CARD", "BANK", "OTHER"]),
  receivedOn: optionalDate,
  note: optionalText(500),
});

/** Money received outside the online pay link (check, cash, Square…). */
export async function recordPayment(session: Session, invoiceId: string, input: z.infer<typeof paymentSchema>) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const inv = await db.invoice.findFirst({ where: { id: invoiceId, companyId: session.company.id } });
    if (!inv) throw new Error("Invoice not found.");
    if (inv.status === "VOID") throw new Error("This invoice is void. Record the payment on the right invoice.");
    await applyPayment(db, session.company.id, invoiceId, {
      amountCents: input.amount!,
      method: input.method,
      receivedAt: input.receivedOn ?? new Date(),
      recordedByUserId: session.userId,
      note: input.note,
    });
    await audit(db, session, { action: "update", entityType: "Invoice", entityId: invoiceId, after: { paymentRecorded: input } });
  });
}

// ------------------------------------------------------------------ email ---

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function loadForEmail(db: Db, companyId: string, invoiceId: string) {
  return db.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: {
      customer: { select: { firstName: true, displayName: true, email: true } },
      lines: { where: { voidedAt: null }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      company: {
        select: {
          name: true, reminderReplyTo: true, reminderPhone: true, invoiceFooter: true,
          brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true, email: true } },
        },
      },
    },
  });
}
type EmailInvoice = NonNullable<Awaited<ReturnType<typeof loadForEmail>>>;

/** Builds the invoice email. Exported for previews and tests. */
export function composeInvoiceEmail(inv: EmailInvoice) {
  const brand = inv.company.brands[0]?.name ?? inv.company.name;
  const phone = inv.company.reminderPhone ?? inv.company.brands[0]?.phone;
  const name = inv.customer.firstName || inv.customer.displayName || "there";
  const balance = inv.totalCents - inv.paidCents;
  const link = payLink(inv.payToken);
  const subject = `Invoice ${inv.number} from ${brand} – ${formatMoney(balance)} due ${formatDate(inv.dueDate)}`;
  const items = inv.lines.map((l) => `• ${l.description}${l.periodStart && l.periodEnd ? ` (${formatDate(l.periodStart)} – ${formatDate(l.periodEnd)})` : ""}: ${formatMoney(l.amountCents)}`);
  const lines = [
    `Hi ${name},`,
    `Here is invoice ${inv.number} from ${brand}.`,
    items.join("\n"),
    [inv.taxCents ? `${inv.taxIncluded ? "Includes sales tax" : "Sales tax"}: ${formatMoney(inv.taxCents)}` : null, `Amount due: ${formatMoney(balance)} by ${formatDate(inv.dueDate)}`].filter(Boolean).join("\n"),
    `View and pay online: ${link}`,
    ...(inv.notes ? [inv.notes] : []),
    `Questions? ${phone ? `Reply to this email or call ${formatPhone(phone)}.` : "Just reply to this email."}`,
    `Thank you,\n${brand}`,
    ...(inv.company.invoiceFooter ? [inv.company.invoiceFooter] : []),
  ];
  const text = lines.join("\n\n");
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#18181b;max-width:560px">${lines
    .map((l) =>
      l.startsWith("View and pay online:")
        ? `<p><a href="${escape(link)}" style="display:inline-block;background:#18181b;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">View and pay ${escape(formatMoney(balance))}</a></p>`
        : `<p>${escape(l).replace(/\n/g, "<br>")}</p>`,
    )
    .join("")}</div>`;
  return { subject, text, html, brand, replyTo: inv.company.reminderReplyTo ?? inv.company.brands[0]?.email ?? null, link };
}

/** Emails one invoice. Works with a signed-in connection or the system one. */
export async function emailInvoice(db: Db, companyId: string, invoiceId: string, to?: string | null) {
  const inv = await loadForEmail(db, companyId, invoiceId);
  if (!inv) throw new Error("Invoice not found.");
  if (inv.status !== "OPEN") throw new Error("Only an open invoice can be sent.");
  const recipient = to || inv.customer.email;
  if (!recipient) throw new Error("This customer has no email address. Add one on the customer page, or type one in.");
  if (!emailConfigured()) throw new Error("Email sending isn't set up yet.");
  const msg = composeInvoiceEmail(inv);
  const result = await sendEmail({ to: recipient, subject: msg.subject, text: msg.text, html: msg.html, replyTo: msg.replyTo, fromName: msg.brand });
  if (result.status !== "SENT") throw new Error(`The email couldn't be sent: ${result.reason}`);
  await db.invoice.update({ where: { id: invoiceId }, data: { sentAt: new Date(), sentTo: recipient } });
  return recipient;
}

export async function sendInvoice(session: Session, invoiceId: string, to: string | null) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const recipient = await emailInvoice(db, session.company.id, invoiceId, to);
    await audit(db, session, { action: "update", entityType: "Invoice", entityId: invoiceId, after: { sentTo: recipient } });
  });
}

/** Daily run: email open invoices that haven't been sent (if the company turned that on). */
export async function autoSendInvoices(db: Db, companyId: string, todayIso: string) {
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { billingAutoSend: true } });
  if (!c.billingAutoSend || !emailConfigured()) return { sent: 0, failed: 0 };
  const due = await db.invoice.findMany({
    where: { companyId, status: "OPEN", sentAt: null, issueDate: { lte: new Date(`${todayIso}T00:00:00Z`) }, customer: { email: { not: null } } },
    select: { id: true },
    take: 200,
  });
  let sent = 0;
  let failed = 0;
  for (const i of due) {
    try {
      await emailInvoice(db, companyId, i.id);
      sent++;
    } catch (e) {
      failed++;
      console.error("Invoice email failed:", e instanceof Error ? e.message : e);
    }
  }
  return { sent, failed };
}

// ------------------------------------------------------ rental billing ---

export const rentalBillingSchema = z.object({
  autoBill: z
    .string()
    .optional()
    .transform((v) => v === "on" || v === "true"),
  nextBillDate: optionalDate,
  redeliveryFee: money,
});

export async function setRentalBilling(session: Session, rentalId: string, input: z.infer<typeof rentalBillingSchema>) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const before = await db.rental.findFirst({ where: { id: rentalId, companyId: session.company.id } });
    if (!before) throw new Error("Rental not found.");
    const after = await db.rental.update({
      where: { id: rentalId },
      data: { autoBill: input.autoBill, nextBillDate: input.nextBillDate, redeliveryFeeCents: input.redeliveryFee },
    });
    await audit(db, session, { action: "update", entityType: "Rental", entityId: rentalId, before, after });
  });
}

/** Office button: create the first invoice now (e.g. to take payment when booking). */
export async function createFirstInvoiceNow(session: Session, rentalId: string) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const r = await db.rental.findFirst({
      where: { id: rentalId, companyId: session.company.id },
      include: { jobs: { where: { type: "DELIVERY", status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!r) throw new Error("Rental not found.");
    const today = todayIn(session.company.timeZone);
    const start = r.startDate ? isoOf(r.startDate) : r.jobs[0] ? isoOf(r.jobs[0].scheduledDate) : r.plannedStartDate ? isoOf(r.plannedStartDate) : today;
    const inv = await chargeFirstInvoice(db, session.company.id, rentalId, start, today, { userId: session.userId, force: true, jobId: r.jobs[0]?.id });
    if (!inv) throw new Error("This rental already has its first invoice.");
    await audit(db, session, { action: "create", entityType: "Invoice", entityId: inv.id, after: inv });
    return inv.id;
  });
}

/** Office button: run today's billing now instead of waiting for the daily run. */
export async function runBillingNow(session: Session) {
  requirePermission(canBill(session));
  return withUser(session.userId, async (db) => {
    const today = todayIn(session.company.timeZone);
    const result = await runBilling(db, session.company.id, today);
    await audit(db, session, { action: "update", entityType: "BillingRun", entityId: session.company.id, after: result });
    return result;
  });
}

// ---------------------------------------------------------------- settings ---

const checkbox = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "true");

export const billingSettingsSchema = z
  .object({
    invoicePrefix: z.string().trim().max(10, "Keep the prefix short (10 characters or less).").regex(/^[A-Za-z0-9-]*$/, "Use letters, numbers and dashes only."),
    nextInvoiceNumber: z.coerce.number().int("Whole number only.").min(1).max(99999999),
    billingAutoCreate: checkbox,
    billingDaysBefore: z.coerce.number().int().min(0, "0 to 30 days.").max(30, "0 to 30 days."),
    billingAutoSend: checkbox,
    firstInvoiceLabel: z.string().trim().min(3, "Enter the wording.").max(120),
    taxRate: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v.replace("%", "") : "0"))
      .refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), "Enter a percentage like 6.75, or 0 for none.")
      .transform((v) => Math.round(Number(v) * 100)),
    taxRentals: checkbox,
    taxServices: checkbox,
    taxIncluded: checkbox,
    payByCard: checkbox,
    payByBank: checkbox,
    invoiceFooter: optionalText(500),
  })
  .refine((v) => v.payByCard || v.payByBank, { path: ["payByCard"], message: "Allow at least one way to pay online." });

export async function getBillingSettings(session: Session) {
  return withUser(session.userId, async (db) => {
    const c = await db.company.findUniqueOrThrow({
      where: { id: session.company.id },
      select: {
        invoicePrefix: true, nextInvoiceNumber: true, billingAutoCreate: true, billingDaysBefore: true, billingAutoSend: true,
        firstInvoiceLabel: true, taxRateBps: true, taxRentals: true, taxServices: true, taxIncluded: true, payByCard: true, payByBank: true, invoiceFooter: true,
      },
    });
    const provider = getPaymentProvider();
    return { ...c, emailReady: emailConfigured(), provider: { name: provider.name, ready: provider.configured(), testMode: provider.testMode() } };
  });
}

export async function saveBillingSettings(session: Session, input: z.infer<typeof billingSettingsSchema>, canManage: boolean) {
  requirePermission(canManage);
  return withUser(session.userId, async (db) => {
    const { taxRate, ...rest } = input;
    const highest = await db.invoice.findMany({ where: { companyId: session.company.id, number: { startsWith: input.invoicePrefix } }, select: { number: true } });
    const used = highest.map((h) => Number(h.number.slice(input.invoicePrefix.length))).filter((n) => Number.isFinite(n));
    if (used.length && input.nextInvoiceNumber <= Math.max(...used)) {
      throw new Error(`Invoice number ${input.invoicePrefix}${Math.max(...used)} already exists – choose a higher next number.`);
    }
    await db.company.update({ where: { id: session.company.id }, data: { ...rest, taxRateBps: taxRate } });
    await audit(db, session, { action: "update", entityType: "BillingSettings", entityId: session.company.id, after: input });
  });
}
