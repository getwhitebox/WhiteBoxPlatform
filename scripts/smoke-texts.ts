// Smoke test for texting (DEV). Twilio is replaced by a stand-in, so nothing is
// really sent. Run: npx tsx --conditions=react-server scripts/smoke-texts.ts
import "dotenv/config";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { payLink } from "../src/lib/app-url";
import { plainText, verifyTwilioSignature } from "../src/lib/sms";
import { createCustomer, customerSchema, setCustomerArchived, updateCustomer } from "../src/server/customers";
import { createManualInvoice, lineSchema, manualInvoiceSchema } from "../src/server/invoices";
import { countUnreadTexts, getCustomerTexts, listConversations, markRead, textCustomer, textInvoice } from "../src/server/texts";
import { POST } from "../src/app/api/texts/[kind]/route";
import { voidTestInvoices } from "./test-cleanup";

const TOKEN = "test-token";
process.env.TWILIO_ACCOUNT_SID = "ACtest";
process.env.TWILIO_AUTH_TOKEN = TOKEN;
process.env.APP_URL = "https://texts.example.test";
const OURS = "+18335550100";
const THEIRS = `+1435555${String(Date.now() % 10000).padStart(4, "0")}`;
const run = Date.now();

// The stand-in for Twilio.
const sent: URLSearchParams[] = [];
let answer: { status: number; body: Record<string, unknown> } | null = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  if (!String(url).startsWith("https://api.twilio.com/")) return realFetch(url, init);
  sent.push(new URLSearchParams(String(init?.body)));
  const a = answer ?? { status: 201, body: { sid: `SMtest${run}-${sent.length}` } };
  return new Response(JSON.stringify(a.body), { status: a.status });
}) as typeof fetch;

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra !== undefined ? `  → ${JSON.stringify(extra)}` : ""}`);
  if (!cond) process.exitCode = 1;
};
const throws = async (label: string, fn: () => Promise<unknown>, match: string) => {
  try { await fn(); ok(label, false, "did not throw"); } catch (e) { ok(label, String((e as Error).message).includes(match), (e as Error).message); }
};
const sign = (url: string, f: Record<string, string>) => createHmac("sha1", TOKEN).update(url + Object.keys(f).sort().map((k) => k + f[k]).join("")).digest("base64");
async function post(kind: string, f: Record<string, string>, signature?: string) {
  const url = `https://texts.example.test/api/texts/${kind}`;
  const req = new NextRequest(url, { method: "POST", body: new URLSearchParams(f).toString(), headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature ?? sign(url, f) } });
  return (await POST(req, { params: Promise.resolve({ kind }) })).status;
}

async function main() {
  // Twilio's own published example (docs: "Validating requests").
  ok("signature matches Twilio's documented example", verifyTwilioSignature("https://mycompany.com/myapp.php?foo=1&bar=2", { CallSid: "CA1234567890ABCDE", Caller: "+14158675309", Digits: "1234", From: "+14158675309", To: "+18005551212" }, "RSOYDt4T1cUTdK1PDd93/VVr8B8=", "12345"));
  ok("curly quotes and dashes become plain", plainText("it’s “9–10”") === `it's "9-10"`);

  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const form = { firstName: "Tess", businessName: "TEST – Texts smoke", phone: THEIRS, remindersOn: "on" };
  const cust = await createCustomer(session, customerSchema.parse(form));
  const load = () => owner.customer.findUniqueOrThrow({ where: { id: cust.id } });

  try {
    await owner.company.update({ where: { id: company.id }, data: { textNumber: null } });
    await throws("no text number → nothing is sent", () => textCustomer(session, cust.id, "hi"), "isn't set up");
    await owner.company.update({ where: { id: company.id }, data: { textNumber: OURS } });

    ok("new customers haven't agreed to texts", (await load()).textsOk === false);
    await throws("no permission → refused", () => textCustomer(session, cust.id, "hi"), "hasn't agreed");
    ok("nothing reached Twilio so far", sent.length === 0);

    await updateCustomer(session, cust.id, customerSchema.parse({ ...form, textsOk: "on" }));
    ok("permission is saved with the date", Boolean((await load()).textsOkAt));
    await textCustomer(session, cust.id, "See you at 9–10.");
    ok("first text names us, goes from our number and says how to stop", sent[0].get("From") === OURS && sent[0].get("To") === THEIRS && /^White Box.*: See you at 9-10\. Reply STOP/.test(sent[0].get("Body")!), sent[0]?.toString());
    await textCustomer(session, cust.id, "Thanks!");
    ok("later texts are sent as typed", sent[1].get("Body") === "Thanks!");

    const invId = await createManualInvoice(session, cust.id, manualInvoiceSchema.parse({}), [lineSchema.parse({ description: "Cleaning", amount: "75" })]);
    await textInvoice(session, invId);
    const inv = await owner.invoice.findUniqueOrThrow({ where: { id: invId } });
    ok("invoice text has the amount and pay link, and is marked sent", sent[2].get("Body")!.includes("$75.00") && sent[2].get("Body")!.includes(payLink(inv.payToken)) && Boolean(inv.sentAt));

    // Incoming
    const msg = { From: THEIRS, To: OURS, Body: "Can you come at 11?", NumMedia: "0", MessageSid: `SMin${run}-1` };
    ok("forged message refused", (await post("incoming", msg, "AAAA")) === 403 && (await owner.textMessage.count({ where: { providerId: msg.MessageSid } })) === 0);
    ok("genuine reply accepted", (await post("incoming", msg)) === 200);
    await post("incoming", msg);
    ok("the same reply twice is kept once", (await owner.textMessage.count({ where: { providerId: msg.MessageSid } })) === 1);
    ok("reply lands on the customer and counts as unread", Boolean((await getCustomerTexts(session, await load()))!.unreadId) && (await countUnreadTexts(session)) >= 1);
    const conv = (await listConversations(session)).find((c) => c.phone === THEIRS);
    ok("Texts page shows who it is", conv?.customer?.id === cust.id && conv.unread === 1, conv);
    await markRead(session, conv!.id);
    ok("mark read clears it", (await listConversations(session)).find((c) => c.phone === THEIRS)?.unread === 0);
    ok("a text to a number that isn't ours is ignored", (await post("incoming", { ...msg, To: "+18005550199", MessageSid: `SMin${run}-x` })) === 200 && (await owner.textMessage.count({ where: { providerId: `SMin${run}-x` } })) === 0);

    // Delivery news
    await post("status", { MessageSid: `SMtest${run}-2`, MessageStatus: "undelivered", ErrorCode: "30005" });
    const bad = await owner.textMessage.findUnique({ where: { providerId: `SMtest${run}-2` } });
    ok("undelivered text shows as failed with the code", bad?.status === "FAILED" && bad.reason!.includes("30005"));

    // STOP / START
    await post("incoming", { ...msg, Body: "Stop", MessageSid: `SMin${run}-2` });
    const before = sent.length;
    await throws("after STOP, texts are refused", () => textCustomer(session, cust.id, "hi"), "replied STOP");
    await throws("after STOP, invoices can't be texted", () => textInvoice(session, invId), "replied STOP");
    await updateCustomer(session, cust.id, customerSchema.parse({ ...form, textsOk: "on" }));
    await throws("ticking the box again doesn't undo STOP", () => textCustomer(session, cust.id, "hi"), "replied STOP");
    ok("nothing was sent after STOP", sent.length === before);
    await post("incoming", { ...msg, Body: "START", MessageSid: `SMin${run}-3` });
    ok("their START undoes it", (await load()).textsStoppedAt === null);

    // Twilio itself says they're stopped; the failed attempt stays on record
    answer = { status: 400, body: { code: 21610, message: "Attempt to send to unsubscribed recipient" } };
    await throws("Twilio's refusal is shown", () => textCustomer(session, cust.id, "hello"), "unsubscribed");
    ok("…and remembered as STOP, with the attempt kept", Boolean((await load()).textsStoppedAt) && (await owner.textMessage.count({ where: { phone: THEIRS, body: "hello", status: "FAILED" } })) === 1);
  } finally {
    await owner.textMessage.updateMany({ where: { companyId: company.id, readAt: null, direction: "IN", customer: { displayName: { startsWith: "TEST" } } }, data: { readAt: new Date() } });
    await owner.company.update({ where: { id: company.id }, data: { textNumber: company.textNumber } });
    await setCustomerArchived(session, cust.id, true);
  }
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => voidTestInvoices(owner).finally(() => owner.$disconnect()));
