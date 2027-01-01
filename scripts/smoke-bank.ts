// Checks the bank connection against DEV with a fake bank: connecting, updates,
// sorting, and the cash flow report. Uses its own test company, so real figures
// and White Box's settings aren't touched. No real bank, no internet.
// Run: npx tsx --conditions=react-server scripts/smoke-bank.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { bucketsFor } from "../src/lib/revenue";
import { canRemember, merchantKey, suggestCategory } from "../src/lib/bank-sorting";
import { BankSignInNeeded, type BankProvider, type BankTxn } from "../src/lib/banks/types";
import { demoProvider } from "../src/lib/banks/demo";
import { fromPlaid } from "../src/lib/banks/plaid";
import { openToken, sealToken } from "../src/lib/banks/token";
import type { Session } from "../src/lib/session";
import { connectDemoBank, disconnectBank, listBanks, listTransactions, setAccountIncluded, sortTransaction, syncBankNow } from "../src/server/banking";
import { cashFlowReport } from "../src/server/cash-flow";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean, extra?: unknown) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond ? "" : `  → ${JSON.stringify(extra)}`}`); if (!cond) process.exitCode = 1; };

async function main() {
  // ---- rules, no database ----
  const sealed = sealToken("access-secret", "company-a");
  const opens = (s: string, who: string) => { try { return openToken(s, who); } catch { return null; } };
  ok("access key is scrambled and opens again", !sealed.includes("access-secret") && opens(sealed, "company-a") === "access-secret");
  ok("a copied or altered key doesn't open", opens(sealed, "company-b") === null && opens(sealed.slice(0, -2) + (sealed.endsWith("AA") ? "BB" : "AA"), "company-a") === null);
  const plaid = { transaction_id: "x", account_id: "a", date: "2026-12-01", amount: 12.34, name: "MAVERIK #407", merchant_name: "Maverik", pending: false, pending_transaction_id: null, personal_finance_category: null };
  ok("Plaid's plus and minus are turned around", fromPlaid(plaid).amountCents === -1234 && fromPlaid({ ...plaid, amount: -500 }).amountCents === 50000);
  const s = (amountCents: number, category: string | null, description = "X") => suggestCategory({ amountCents, category, description, merchant: null });
  ok("suggestions", s(-1, "TRANSPORTATION_GAS") === "fuel" && s(-1, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT") === "transfer" && s(-1, "LOAN_PAYMENTS_CAR_PAYMENT") === "loans" && s(1, "TRANSFER_IN_DEPOSIT", "STRIPE TRANSFER") === "customers");
  ok("unclear ones wait for a person", s(-1, "TRANSFER_OUT_ACCOUNT_TRANSFER") === null && s(1, "TRANSFER_IN_DEPOSIT", "MOBILE DEPOSIT") === null && s(-1, null) === null);
  ok("a refund goes back to its category", s(500, "TRANSPORTATION_GAS") === "fuel");
  ok("same business recognised; checks never are", merchantKey(null, "MAVERIK #407") === merchantKey("Maverik", "") && canRemember("maverik") && !canRemember(merchantKey(null, "CHECK 1048")) && !canRemember("mobile deposit"));

  // ---- a company of its own ----
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const org = await owner.organization.upsert({ where: { slug: "test-bank-smoke" }, update: {}, create: { name: "TEST – Bank smoke", slug: "test-bank-smoke", archivedAt: new Date() } });
  const company = await owner.company.upsert({
    where: { organizationId_slug: { organizationId: org.id, slug: "test-bank-smoke" } }, update: {},
    create: { organizationId: org.id, name: "TEST – Bank smoke", slug: "test-bank-smoke", unitPrefix: "TB", archivedAt: new Date() },
  });
  const session = { userId: admin.id, isPlatformAdmin: true, roles: [], companies: [], company: { id: company.id, name: company.name, organizationId: org.id, timeZone: "America/Denver" } } as unknown as Session;
  // Start clean if an earlier run stopped halfway (this company only holds test data).
  const wipe = async () => { const w = { where: { companyId: company.id } }; await owner.bankTransaction.deleteMany(w); await owner.bankRule.deleteMany(w); await owner.bankAccount.deleteMany(w); await owner.bankConnection.deleteMany(w); };
  await wipe();

  // The made-up bank, but with a list we control.
  const real: BankProvider = { ...demoProvider };
  let token = "", next: { added: BankTxn[]; modified: BankTxn[]; removed: string[] } = { added: [], modified: [], removed: [] };
  let n = 0;
  const txn = (id: string, account: "checking" | "card", date: string, dollars: number, description: string, category: string | null, more: Partial<BankTxn> = {}): BankTxn =>
    ({ id: `${token}-${id}`, accountId: `${token}:${account}`, date, amountCents: Math.round(dollars * 100), description, merchant: null, category, pending: false, replacesId: null, ...more });
  demoProvider.exchange = async () => { const r = await real.exchange(""); token = r.accessToken; next = { ...next, added: first() }; return r; };
  demoProvider.changes = async () => ({ ...next, cursor: `c${++n}` });
  const first = () => [
    txn("fuel1", "card", "2005-03-01", -50, "MAVERIK #401", "TRANSPORTATION_GAS"),
    txn("sign1", "card", "2005-03-02", -100, "SQ *DESERT SIGN 01", "OTHER_OTHER"),
    txn("sign2", "card", "2005-04-02", -110, "SQ *DESERT SIGN 02", "OTHER_OTHER"),
    txn("stripe", "checking", "2005-03-03", 1000, "STRIPE TRANSFER", "TRANSFER_IN_DEPOSIT"),
    txn("loan", "checking", "2005-03-04", -300, "TRUCK LOAN", "LOAN_PAYMENTS_CAR_PAYMENT"),
    txn("pay-out", "checking", "2005-03-05", -150, "CARD PAYMENT", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
    txn("pay-in", "card", "2005-03-05", 150, "PAYMENT RECEIVED", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
    txn("refund", "card", "2005-03-06", 20, "MAVERIK #401", "TRANSPORTATION_GAS"),
    txn("pend", "card", "2005-03-07", -40, "SOME DINER", null, { pending: true }),
    txn("check", "checking", "2005-03-08", -260, "CHECK 1048", null),
  ];
  ok("connecting brings in the transactions", (await connectDemoBank(session)) === 10);
  const [bank] = (await listBanks(session)).connections;
  ok("the access key never reaches the screens", bank.accounts.length === 2 && !JSON.stringify(bank).includes(token));

  const list = (show: string) => listTransactions(session, { show });
  const open = await list("unsorted");
  ok("four wait to be sorted", open.unsorted === 4, open.items.map((i) => i.description));
  const cat = (key: string) => open.categories.find((c) => c.key === key)!.id;
  const find = (d: string) => open.items.find((i) => i.description === d)!;
  ok("sorting one sorts the same business too", (await sortTransaction(session, find("SQ *DESERT SIGN 01").id, cat("advertising"))) === 1);
  ok("a check isn't remembered", (await sortTransaction(session, find("CHECK 1048").id, cat("repairs"))) === 0);
  await sortTransaction(session, find("SOME DINER").id, cat("travel"));

  const march = async () => cashFlowReport(session, "2005-03-01", "2005-03-31");
  let r = await march();
  ok("money in: only the $1,000 (card payment left out)", r.total.in === 100000, r.total);
  ok("money out: 50−20 fuel, 100 sign, 300 loan, 40, 260", r.total.out === 73000, r.total);
  ok("expenses leave out the loan; deposits aren't counted as revenue twice", r.profit.expenses === 43000 && r.customerDeposits === 100000 && r.profit.revenue === 0 && r.profit.estimate === -43000, r.profit);
  ok("bars add up", r.buckets.reduce((a, b) => a + b.in - b.out, 0) === r.left && r.left === 27000 && r.buckets.length === bucketsFor("2005-03-01", "2005-03-31").list.length);

  // The pending meal becomes final with a tip, a new sign bill, one taken back, one changed.
  next = {
    added: [txn("final", "card", "2005-03-08", -46, "SOME DINER", null, { replacesId: `${token}-pend` }), txn("sign3", "card", "2005-03-20", -90, "SQ *DESERT SIGN 03", "OTHER_OTHER"), txn("fuel1", "card", "2005-03-01", -50, "MAVERIK #401", "TRANSPORTATION_GAS")],
    modified: [txn("check", "checking", "2005-03-08", -265, "CHECK 1048", null)],
    removed: [`${token}-pend`],
  };
  ok("update adds only what's new", (await syncBankNow(session, bank.id)) === 2);
  r = await march();
  ok("tip, new bill and change are counted; pending copy isn't", r.total.out === 73000 + 600 + 9000 + 500, r.total);
  ok("everything stayed sorted", r.unsorted.count === 0, r.unsorted);

  await setAccountIncluded(session, bank.accounts.find((a) => a.type === "credit")!.id, false);
  ok("a personal card can be left out", (await march()).total.out === 30000 + 26500);
  await setAccountIncluded(session, bank.accounts.find((a) => a.type === "credit")!.id, true);

  demoProvider.changes = async () => { throw new BankSignInNeeded(); };
  let said = "";
  try { await syncBankNow(session, bank.id); } catch (e) { said = (e as Error).message; }
  ok("bank wants a new sign-in: shown, nothing lost", /sign in again/.test(said) && (await listBanks(session)).connections[0].status === "NEEDS_SIGN_IN" && (await march()).total.out === 83100);
  demoProvider.changes = async () => ({ ...next, cursor: `c${++n}` });

  let twice = "";
  try { await connectDemoBank(session); } catch (e) { twice = (e as Error).message; }
  ok("the same account can't be connected twice", /already connected/.test(twice), twice);

  let blocked = 0;
  const staff = { ...session, isPlatformAdmin: false, roles: ["OFFICE_STAFF"] } as unknown as Session;
  for (const f of [() => listBanks(staff), () => listTransactions(staff, { show: "all" }), () => cashFlowReport(staff, "2005-03-01", "2005-03-31"), () => syncBankNow(staff, bank.id)]) await f().catch(() => blocked++);
  ok("office staff can't see or use any of it", blocked === 4);

  // Disconnect like a real bank (history stays), then connect again.
  await owner.bankConnection.update({ where: { id: bank.id }, data: { status: "DISCONNECTED", accessTokenEnc: null } });
  const before = (await march()).total.out;
  next = { added: [], modified: [], removed: [] };
  await connectDemoBank(session);
  const again = await march();
  ok("connecting again doesn't count the same dates twice", before === 83100 && again.count === 9, [before, again.count]);
  const [second] = (await listBanks(session)).connections;
  await disconnectBank(session, second.id);
  ok("disconnecting throws away the access key", (await owner.bankConnection.findUniqueOrThrow({ where: { id: second.id } })).accessTokenEnc === null);
  ok("the made-up bank stops counting", (await march()).count === 0);
  await wipe();
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => owner.$disconnect());
