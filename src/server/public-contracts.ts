// =============================================================================
// The customer's signing page (/sign/<token>). Nobody is signed in, so this uses
// the system connection – but ONLY for the single contract whose secret link
// was given. This is the only code that can mark a contract signed.
// =============================================================================
import "server-only";
import { createHash } from "node:crypto";
import { systemDb } from "@/lib/system-db";
import { checkMark, parseContract, type Mark } from "@/lib/contract-text";
import { formatDateTime, formatDayIn } from "@/lib/format";
import { contractPdf } from "@/server/contract-pdf";
import { contractHash, contractSender, emailSignedCopies, isExpired } from "@/server/contracts";

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
export type Visitor = { ip: string | null; userAgent: string | null };

async function findByToken(token: string) {
  if (!TOKEN.test(token)) return null;
  return systemDb().contract.findUnique({
    where: { signToken: token },
    omit: { signedPdf: true },
    include: {
      customer: { select: { displayName: true } },
      events: { orderBy: { createdAt: "asc" }, select: { type: true, createdAt: true } },
      company: { select: { name: true, timeZone: true, reminderReplyTo: true, reminderPhone: true, brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true, email: true } } } },
    },
  });
}

/** Only what the signer needs to see. */
export async function getPublicContract(token: string) {
  const c = await findByToken(token);
  if (!c) return null;
  const { brand, replyTo } = contractSender(c);
  return {
    title: c.title, body: c.body, brand, email: replyTo, phone: c.company.reminderPhone ?? c.company.brands[0]?.phone ?? null, customerName: c.customer.displayName,
    state: c.status === "SENT" ? (isExpired(c) ? ("EXPIRED" as const) : ("OPEN" as const)) : c.status,
    signedAt: c.signedAt ? formatDateTime(c.signedAt, c.company.timeZone) : null,
    today: formatDayIn(new Date(), c.company.timeZone),
  };
}

/** Called once the page is open in a real browser (mail scanners don't count). */
export async function recordView(token: string, v: Visitor) {
  const c = await findByToken(token);
  if (!c || c.status !== "SENT") return;
  const last = c.events.filter((e) => e.type === "VIEWED").at(-1);
  if (last && Date.now() - last.createdAt.getTime() < 3_600_000) return;
  await systemDb().contractEvent.create({ data: { companyId: c.companyId, contractId: c.id, type: "VIEWED", ip: v.ip, userAgent: v.userAgent } });
}

export type SignInput = { consent: boolean; name: string; signature: unknown; initials: unknown; placed: unknown };

/** Signs the contract. Throws a message the signer can act on. Returns its id. */
export async function signContract(token: string, input: SignInput, v: Visitor) {
  const c = await findByToken(token);
  if (!c) throw new Error("This contract link isn't valid.");
  if (c.status === "SIGNED") throw new Error("This contract has already been signed.");
  if (c.status === "VOID") throw new Error("This contract was cancelled. Please contact us.");
  if (isExpired(c)) throw new Error("This link has expired. Please contact us for a new one.");
  if (c.bodyHash !== contractHash(c.title, c.body)) throw new Error("This contract can't be signed right now. Please contact us.");

  const { fields } = parseContract(c.body);
  if (input.consent !== true) throw new Error("Please agree to sign electronically first.");
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 100) throw new Error("Please type your full name.");
  const signature = checkMark(input.signature);
  if (!signature) throw new Error("Please create your signature.");
  const needsInitials = fields.some((f) => f.kind === "initials");
  const initials = needsInitials ? checkMark(input.initials) : null;
  if (needsInitials && !initials) throw new Error("Please create your initials.");
  const placed = new Set(Array.isArray(input.placed) ? input.placed : []);
  const missed = fields.filter((f) => (f.kind === "signature" || f.kind === "initials") && !placed.has(f.id)).length;
  if (missed) throw new Error(`Please fill in every spot – ${missed} left.`);

  const at = new Date();
  const zone = c.company.timeZone;
  const when = (d: Date) => `${formatDateTime(d, zone)} (${zone.replace(/_/g, " ")})`;
  const first = (type: string) => c.events.find((e) => e.type === type)?.createdAt;
  const pdf = await contractPdf({
    title: c.title, body: c.body, brand: contractSender(c).brand, signerName: name, signature, initials, dateText: formatDayIn(at, zone),
    record: [
      ["Contract", c.title],
      ["Contract ID", c.id],
      ["Customer", c.customer.displayName],
      ["Signed by", name],
      ...(c.sentTo ? [["Signing link emailed to", c.sentTo] as [string, string]] : []),
      ...(first("VIEWED") ? [["First opened", when(first("VIEWED")!)] as [string, string]] : []),
      ["Signed", when(at)],
      ["IP address", v.ip ?? "Not available"],
      ["Device", v.userAgent ?? "Not available"],
      ["Fingerprint of the exact wording signed (SHA-256)", c.bodyHash],
    ],
  });

  await systemDb().$transaction(async (tx) => {
    // Only one signature can win, however many times the button is pressed.
    const r = await tx.contract.updateMany({
      where: { id: c.id, status: "SENT", expiresAt: { gt: at } },
      data: {
        status: "SIGNED", signerName: name, signature: signature as Mark, ...(initials ? { initials: initials as Mark } : {}), signedAt: at,
        signerIp: v.ip, signerUserAgent: v.userAgent, signedPdf: Uint8Array.from(pdf), signedPdfHash: createHash("sha256").update(pdf).digest("hex"),
      },
    });
    if (r.count !== 1) throw new Error("This contract has already been signed.");
    await tx.contractEvent.create({ data: { companyId: c.companyId, contractId: c.id, type: "SIGNED", detail: name, ip: v.ip, userAgent: v.userAgent, createdAt: at } });
  });
  return c.id;
}

export const sendSignedCopies = (id: string) => emailSignedCopies(systemDb(), id);

export async function getPublicSignedPdf(token: string) {
  if (!TOKEN.test(token)) return null;
  return systemDb().contract.findFirst({ where: { signToken: token, status: "SIGNED" }, select: { title: true, signedPdf: true } });
}
