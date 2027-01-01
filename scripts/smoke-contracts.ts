// Smoke test for contracts (DEV): make → open → sign → signed copy. Emails go
// to a stand-in. Run: npx tsx --conditions=react-server scripts/smoke-contracts.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PDFDocument } from "pdf-lib";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { createCustomer, customerSchema, setCustomerArchived } from "../src/server/customers";
import { createJobSite, jobSiteSchema } from "../src/server/job-sites";
import { archiveTemplate, createContract, draftContract, emailContract, getContract, getSignedPdf, listContracts, listTemplates, saveTemplate, voidContract } from "../src/server/contracts";
import { getPublicContract, getPublicSignedPdf, recordView, sendSignedCopies, signContract } from "../src/server/public-contracts";

process.env.RESEND_API_KEY = "re_test";
process.env.EMAIL_FROM = "Test <test@example.test>";
const mail: { to: string[]; subject: string; text: string; attachments?: { content: string }[] }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  if (!String(url).startsWith("https://api.resend.com/")) return realFetch(url, init);
  mail.push(JSON.parse(String(init?.body)));
  return new Response(JSON.stringify({ id: "test" }), { status: 200 });
}) as typeof fetch;

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra !== undefined ? `  → ${JSON.stringify(extra)}` : ""}`);
  if (!cond) process.exitCode = 1;
};
const throws = async (label: string, fn: () => Promise<unknown>, match: string) => {
  try { await fn(); ok(label, false, "did not throw"); } catch (e) { ok(label, String((e as Error).message).includes(match), (e as Error).message); }
};

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const cust = await createCustomer(session, customerSchema.parse({ firstName: "Sign", lastName: "Er", businessName: "TEST – Contract smoke", email: "signer@example.test" }));
  const site = await createJobSite(session, cust.id, jobSiteSchema.parse({ name: "7 Pen St", status: "QUOTE", siteAddressLine1: "7 Pen St", siteCity: "St George", siteState: "UT" }));
  const name = `TEST wording ${Date.now()}`;
  await saveTemplate(session, null, { name, body: "{{customer_name}} at {{site_address}}. Rent: {{rent}}\n\nRead. [[initials]]\n\n[[signature]] [[name]] [[date]]" }, true);
  const t = (await listTemplates(session)).find((x) => x.name === name)!;
  const who = { ip: "203.0.113.7", userAgent: "Smoke test" };
  const strokes = [Array.from({ length: 60 }, (_, i) => [50 + i * 8, 100 + Math.sin(i / 3) * 50]).flat()];
  const good = { consent: true, name: "Sign Er", signature: { strokes }, initials: { strokes }, placed: [0, 1] };

  try {
    const draft = (await draftContract(session, cust.id, t.id, site.id))!;
    ok("details filled in, unknown rent left visible", draft.body.startsWith("TEST – Contract smoke, Sign Er at 7 Pen St, St George, UT. Rent: {{rent}}"), draft.body);
    await throws("can't create with details missing", () => createContract(session, cust.id, { projectId: site.id, title: draft.title, body: draft.body }), "Rent");
    const id = await createContract(session, cust.id, { projectId: site.id, title: draft.title, body: draft.body.replace("{{rent}}", "$185.00 per month") });
    const token = (await getContract(session, id))!.signToken;
    await emailContract(session, id, null);
    ok("signing link emailed", mail[0]?.to[0] === "signer@example.test" && mail[0].text.includes(`/sign/${token}`));

    ok("customer sees the contract", (await getPublicContract(token))?.state === "OPEN");
    ok("a wrong link shows nothing", (await getPublicContract("x".repeat(32))) === null);
    await recordView(token, who);
    await recordView(token, who);
    ok("opening is recorded once", (await getContract(session, id))!.events.filter((e) => e.type === "VIEWED").length === 1);

    await throws("consent is required", () => signContract(token, { ...good, consent: false }, who), "agree to sign");
    await throws("a dot isn't a signature", () => signContract(token, { ...good, signature: { strokes: [[5, 5]] } }, who), "create your signature");
    await throws("every spot must be filled", () => signContract(token, { ...good, placed: [1] }, who), "1 left");
    ok("no signed copy before signing", (await getPublicSignedPdf(token)) === null);
    const results = await Promise.allSettled([signContract(token, good, who), signContract(token, good, who)]);
    ok("pressing twice signs once", results.filter((r) => r.status === "fulfilled").length === 1, results.map((r) => r.status === "rejected" && String(r.reason)));

    const c = (await getContract(session, id))!;
    ok("signed, with name, time, address and device", c.status === "SIGNED" && c.signerName === "Sign Er" && Boolean(c.signedAt) && c.signerIp === who.ip && c.signerUserAgent === who.userAgent);
    const pdf = (await getSignedPdf(session, id))?.signedPdf;
    ok("signed PDF is stored", Boolean(pdf) && (await PDFDocument.load(pdf!)).getPageCount() === 2);
    await sendSignedCopies(id);
    ok("signed copy emailed to the customer with the PDF", mail.some((m) => m.to[0] === "signer@example.test" && m.subject.startsWith("Signed copy") && Boolean(m.attachments?.[0].content)));
    await throws("a signed contract can't be voided", () => voidContract(session, id, null), "hasn't been signed");
    await throws("nor changed, even by the owner", () => owner.contract.update({ where: { id }, data: { signerName: "Someone Else" } }), "never be changed");
    await throws("nor deleted", () => owner.contract.delete({ where: { id } }), "never deleted");

    const id2 = await createContract(session, cust.id, { projectId: null, title: "Second", body: "[[signature]]" });
    const token2 = (await getContract(session, id2))!.signToken;
    await throws("wording can't change once made", () => owner.contract.update({ where: { id: id2 }, data: { body: "other" } }), "never be changed");
    await owner.contract.update({ where: { id: id2 }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await throws("an expired link can't sign", () => signContract(token2, { ...good, placed: [0] }, who), "expired");
    await voidContract(session, id2, "Smoke test");
    await throws("a voided contract can't be signed", () => signContract(token2, { ...good, placed: [0] }, who), "cancelled");
    ok("both show on the customer", (await listContracts(session, cust.id)).length === 2);
  } finally {
    await archiveTemplate(session, t.id, true);
    await setCustomerArchived(session, cust.id, true);
  }
}
main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => owner.$disconnect());
