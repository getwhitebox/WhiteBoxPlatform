// =============================================================================
// Contracts, office side: wording templates, making a contract for a customer,
// sending the signing link, voiding. Signing itself happens only on the
// customer's page (src/server/public-contracts.ts).
// =============================================================================
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { signLink } from "@/lib/app-url";
import { contractProblems, fillContract, type MergeField } from "@/lib/contract-text";
import { emailConfigured, sendEmail } from "@/lib/email";
import { formatAddress, formatDate, formatMoney, formatPhone, fullName } from "@/lib/format";
import { audit } from "@/server/audit";
import { optionalEmail, optionalText, optionalUuid, requiredText } from "@/server/forms";
import { canEditCustomers, requirePermission } from "@/server/permissions";
import { todayIn } from "@/server/rentals";

export const LINK_DAYS = 30;
export const linkExpiry = () => new Date(Date.now() + LINK_DAYS * 86_400_000);
export const contractHash = (title: string, body: string) => createHash("sha256").update(`${title}\n${body}`).digest("hex");
export const isExpired = (c: { status: string; expiresAt: Date }) => c.status === "SENT" && c.expiresAt.getTime() < Date.now();

// -------------------------------------------------------------- templates ---

export const templateSchema = z.object({
  name: requiredText("name", 120),
  body: z.string().trim().min(1, "Add the contract wording.").max(100_000, "That's too long for one contract."),
});

export async function listTemplates(session: Session) {
  requirePermission(canEditCustomers(session));
  return withUser(session.userId, (db) =>
    db.contractTemplate.findMany({ where: { companyId: session.company.id, archivedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, body: true, updatedAt: true } }),
  );
}

export async function saveTemplate(session: Session, id: string | null, input: z.infer<typeof templateSchema>, canManage: boolean) {
  requirePermission(canManage);
  await withUser(session.userId, async (db) => {
    const before = id ? await db.contractTemplate.findFirst({ where: { id, companyId: session.company.id, archivedAt: null } }) : null;
    if (id && !before) throw new Error("Contract wording not found.");
    const after = before
      ? await db.contractTemplate.update({ where: { id: before.id }, data: input })
      : await db.contractTemplate.create({ data: { ...input, companyId: session.company.id } });
    await audit(db, session, { action: before ? "update" : "create", entityType: "ContractTemplate", entityId: after.id, before, after });
  });
}

export async function archiveTemplate(session: Session, id: string, canManage: boolean) {
  requirePermission(canManage);
  await withUser(session.userId, async (db) => {
    const before = await db.contractTemplate.findFirst({ where: { id, companyId: session.company.id } });
    if (!before) throw new Error("Contract wording not found.");
    await db.contractTemplate.update({ where: { id }, data: { archivedAt: new Date() } });
    await audit(db, session, { action: "archive", entityType: "ContractTemplate", entityId: id });
  });
}

// ---------------------------------------------------------- new contracts ---

export async function getNewContractOptions(session: Session, customerId: string) {
  requirePermission(canEditCustomers(session));
  if (!z.uuid().safeParse(customerId).success) return null;
  return withUser(session.userId, (db) =>
    db.customer.findFirst({
      where: { id: customerId, companyId: session.company.id, archivedAt: null },
      select: { id: true, displayName: true, projects: { where: { archivedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, name: true } } },
    }),
  );
}

/** Same amount for every box: "$185.00". Different: "WB001 $185.00, WB002 $200.00". */
function perBox(rows: { unit: string; cents: number | null }[], suffix = "") {
  const known = rows.filter((r) => r.cents !== null);
  if (known.length === 0 || known.length < rows.length) return null;
  const same = known.every((r) => r.cents === known[0].cents);
  return same ? `${formatMoney(known[0].cents)}${suffix}` : known.map((r) => `${r.unit} ${formatMoney(r.cents)}${suffix}`).join(", ");
}
const PER = { MONTHLY: "per month", WEEKLY: "per week", DAILY: "per day" } as const;

/** The template with this customer's and job site's details filled in. */
export async function draftContract(session: Session, customerId: string, templateId: string, projectId: string | null) {
  requirePermission(canEditCustomers(session));
  const companyId = session.company.id;
  return withUser(session.userId, async (db) => {
    const t = await db.contractTemplate.findFirst({ where: { id: templateId, companyId, archivedAt: null } });
    const c = await db.customer.findFirst({ where: { id: customerId, companyId } });
    if (!t || !c) return null;
    const company = await db.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { name: true, reminderPhone: true, brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true } } },
    });
    const p = projectId
      ? await db.project.findFirst({
          where: { id: projectId, customerId, companyId },
          include: { rentals: { where: { status: { in: ["RESERVED", "ACTIVE"] }, archivedAt: null }, orderBy: { createdAt: "asc" }, include: { container: { select: { unitNumber: true } } } } },
        })
      : null;
    const rentals = p?.rentals ?? [];
    const per = rentals.length && rentals.every((r) => r.ratePeriod === rentals[0].ratePeriod) ? ` ${PER[rentals[0].ratePeriod]}` : null;
    const amounts = (pick: (r: (typeof rentals)[number]) => number | null, suffix = "") =>
      perBox(rentals.map((r) => ({ unit: r.container.unitNumber, cents: pick(r) })), rentals.length > 1 && suffix ? `${suffix} per box` : suffix);
    const start = rentals.map((r) => r.startDate ?? r.plannedStartDate).filter((d): d is Date => Boolean(d)).sort((a, b) => a.getTime() - b.getTime())[0];
    const phone = company.reminderPhone ?? company.brands[0]?.phone;

    const values: Record<MergeField, string | null> = {
      customer_name: [c.businessName, fullName(c.firstName, c.lastName)].filter(Boolean).join(", "),
      customer_address: formatAddress({ line1: c.addressLine1, line2: c.addressLine2, city: c.city, state: c.state, postalCode: c.postalCode }).replace(/^[A-Z]{2}$/, ""),
      customer_phone: c.phone,
      customer_email: c.email,
      site_address: p ? formatAddress({ line1: p.siteAddressLine1, line2: p.siteAddressLine2, city: p.siteCity, state: p.siteState, postalCode: p.sitePostalCode }).replace(/^[A-Z]{2}$/, "") : null,
      boxes: rentals.map((r) => r.container.unitNumber).join(", "),
      start_date: start ? formatDate(start) : null,
      rent: per ? amounts((r) => r.rateCents, per) : null,
      delivery_fee: amounts((r) => r.deliveryFeeCents),
      redelivery_fee: amounts((r) => r.redeliveryFeeCents),
      pickup_fee: amounts((r) => r.pickupFeeCents),
      company_name: company.name,
      company_phone: phone ? formatPhone(phone) : null,
      today: formatDate(new Date(`${todayIn(session.company.timeZone)}T00:00:00Z`)),
    };
    return { title: t.name, body: fillContract(t.body, values) };
  });
}

export const contractSchema = z.object({
  projectId: optionalUuid,
  title: requiredText("title", 120),
  body: z.string().trim().min(1, "Add the contract wording.").max(100_000, "That's too long for one contract."),
});

/** Makes the final contract. From here on its wording can't change. */
export async function createContract(session: Session, customerId: string, input: z.infer<typeof contractSchema>) {
  requirePermission(canEditCustomers(session));
  const problems = contractProblems(input.body, "send");
  if (problems.length) throw new Error(`The contract isn't ready: ${problems.join(" ")}`);
  const companyId = session.company.id;
  return withUser(session.userId, async (db) => {
    if (!(await db.customer.count({ where: { id: customerId, companyId, archivedAt: null } }))) throw new Error("Customer not found.");
    if (input.projectId && !(await db.project.count({ where: { id: input.projectId, customerId, companyId } }))) throw new Error("That job site doesn't belong to this customer.");
    const c = await db.contract.create({
      data: {
        companyId, customerId, projectId: input.projectId, title: input.title, body: input.body, bodyHash: contractHash(input.title, input.body),
        signToken: randomBytes(24).toString("base64url"), expiresAt: linkExpiry(), createdByUserId: session.userId,
      },
    });
    await db.contractEvent.create({ data: { companyId, contractId: c.id, type: "CREATED", detail: session.fullName ?? session.email } });
    await audit(db, session, { action: "create", entityType: "Contract", entityId: c.id, after: { title: c.title, customerId, bodyHash: c.bodyHash } });
    return c.id;
  });
}

// ----------------------------------------------------------------- reading ---

const listSelect = { id: true, title: true, status: true, createdAt: true, signedAt: true, expiresAt: true, sentTo: true, customer: { select: { id: true, displayName: true } }, project: { select: { name: true } } } as const;

export async function listContracts(session: Session, customerId?: string) {
  if (!canEditCustomers(session)) return [];
  return withUser(session.userId, (db) =>
    db.contract.findMany({ where: { companyId: session.company.id, customerId }, orderBy: { createdAt: "desc" }, take: 200, select: listSelect }),
  );
}

export async function getContract(session: Session, id: string) {
  requirePermission(canEditCustomers(session));
  if (!z.uuid().safeParse(id).success) return null;
  return withUser(session.userId, (db) =>
    db.contract.findFirst({
      where: { id, companyId: session.company.id },
      omit: { signedPdf: true },
      include: { customer: { select: { id: true, displayName: true, email: true } }, project: { select: { id: true, name: true } }, events: { orderBy: { createdAt: "asc" } } },
    }),
  );
}

export async function getSignedPdf(session: Session, id: string) {
  requirePermission(canEditCustomers(session));
  if (!z.uuid().safeParse(id).success) return null;
  return withUser(session.userId, (db) => db.contract.findFirst({ where: { id, companyId: session.company.id, status: "SIGNED" }, select: { title: true, signedPdf: true } }));
}

// ----------------------------------------------------------------- sending ---

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const html = (lines: string[], button?: { url: string; label: string }) =>
  `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#18181b;max-width:560px">${lines
    .map((l) => (button && l.endsWith(button.url) ? `<p><a href="${escape(button.url)}" style="display:inline-block;background:#18181b;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${escape(button.label)}</a></p>` : `<p>${escape(l).replace(/\n/g, "<br>")}</p>`))
    .join("")}</div>`;

export async function loadContractForEmail(db: Db, id: string) {
  return db.contract.findUniqueOrThrow({
    where: { id },
    select: {
      id: true, companyId: true, title: true, status: true, signToken: true, sentTo: true, signerName: true, signedPdf: true,
      customer: { select: { firstName: true, displayName: true, email: true } },
      company: { select: { name: true, reminderReplyTo: true, reminderPhone: true, brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true, email: true } } } },
    },
  });
}
type EmailContract = Awaited<ReturnType<typeof loadContractForEmail>>;

export function contractSender(c: Pick<EmailContract, "company">) {
  const brand = c.company.brands[0]?.name ?? c.company.name;
  const phone = c.company.reminderPhone ?? c.company.brands[0]?.phone;
  return { brand, replyTo: c.company.reminderReplyTo ?? c.company.brands[0]?.email ?? null, contact: phone ? `Reply to this email or call ${formatPhone(phone)}.` : "Just reply to this email." };
}

export function composeSignRequest(c: EmailContract) {
  const { brand, contact } = contractSender(c);
  const url = signLink(c.signToken);
  const lines = [
    `Hi ${c.customer.firstName || c.customer.displayName},`,
    `Your ${brand} contract is ready: ${c.title}. You can read it and sign it on your phone or computer. It takes a few minutes, and you'll get a signed copy by email.`,
    `Read and sign: ${url}`,
    `This link is just for you and works for ${LINK_DAYS} days. Please don't forward it.`,
    `Questions, or rather sign on paper? ${contact}`,
    `Thank you,\n${brand}`,
  ];
  return { subject: `Please sign: ${c.title} – ${brand}`, text: lines.join("\n\n"), html: html(lines, { url, label: "Read and sign" }) };
}

export const sendContractSchema = z.object({ to: optionalEmail });

export async function emailContract(session: Session, id: string, to: string | null) {
  requirePermission(canEditCustomers(session));
  await withUser(session.userId, async (db) => {
    const owned = await db.contract.findFirst({ where: { id, companyId: session.company.id }, select: { status: true } });
    if (!owned) throw new Error("Contract not found.");
    if (owned.status !== "SENT") throw new Error("Only a contract that's waiting for a signature can be sent.");
    const c = await loadContractForEmail(db, id);
    const recipient = to || c.customer.email;
    if (!recipient) throw new Error("This customer has no email address. Type one in, or add it on the customer page.");
    if (!emailConfigured()) throw new Error("Email sending isn't set up yet.");
    const { brand, replyTo } = contractSender(c);
    const msg = composeSignRequest(c);
    const r = await sendEmail({ to: recipient, ...msg, replyTo, fromName: brand });
    if (r.status !== "SENT") throw new Error(`The email couldn't be sent: ${r.reason}`);
    await db.contract.update({ where: { id }, data: { sentTo: recipient, expiresAt: linkExpiry() } });
    await db.contractEvent.create({ data: { companyId: c.companyId, contractId: id, type: "EMAILED", detail: recipient } });
  });
}

/** The signed PDF to the customer and the office. Never throws. */
export async function emailSignedCopies(db: Db, id: string) {
  try {
    const c = await loadContractForEmail(db, id);
    if (c.status !== "SIGNED" || !c.signedPdf || !emailConfigured()) return;
    const { brand, replyTo, contact } = contractSender(c);
    const attachments = [{ filename: `${c.title.replace(/[^\w -]+/g, "").trim() || "Contract"} - signed.pdf`, content: c.signedPdf }];
    const customer = c.sentTo || c.customer.email;
    const mail = [
      ...(customer ? [{ to: customer, subject: `Signed copy: ${c.title} – ${brand}`, lines: [`Hi ${c.customer.firstName || c.customer.displayName},`, `Thank you for signing. Your signed copy of ${c.title} is attached.`, `Questions? ${contact}`, `Thank you,\n${brand}`] }] : []),
      ...(replyTo && replyTo !== customer ? [{ to: replyTo, subject: `Signed: ${c.title} – ${c.customer.displayName}`, lines: [`${c.signerName} signed ${c.title} for ${c.customer.displayName}. The signed copy is attached, and it's saved on the customer's page.`] }] : []),
    ];
    for (const m of mail) {
      const r = await sendEmail({ to: m.to, subject: m.subject, text: m.lines.join("\n\n"), html: html(m.lines), replyTo, fromName: brand, attachments });
      if (r.status === "SENT") await db.contractEvent.create({ data: { companyId: c.companyId, contractId: id, type: "COPY_EMAILED", detail: m.to } });
      else console.error("Signed contract copy wasn't emailed:", r.reason);
    }
  } catch (e) {
    console.error("Signed contract copies failed:", e);
  }
}

export const voidContractSchema = z.object({ reason: optionalText(300) });

export async function voidContract(session: Session, id: string, reason: string | null) {
  requirePermission(canEditCustomers(session));
  await withUser(session.userId, async (db) => {
    const r = await db.contract.updateMany({ where: { id, companyId: session.company.id, status: "SENT" }, data: { status: "VOID", voidReason: reason } });
    if (r.count === 0) throw new Error("Only a contract that hasn't been signed can be voided.");
    await db.contractEvent.create({ data: { companyId: session.company.id, contractId: id, type: "VOIDED", detail: reason } });
    await audit(db, session, { action: "update", entityType: "Contract", entityId: id, after: { status: "VOID", reason } });
  });
}

/** Contracts sent to a customer and still waiting for a signature. */
export async function countUnsigned(session: Session) {
  if (!canEditCustomers(session)) return 0;
  return withUser(session.userId, (db) => db.contract.count({ where: { companyId: session.company.id, status: "SENT", expiresAt: { gt: new Date() } } }));
}
