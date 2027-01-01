// =============================================================================
// Bank connection: connecting, daily updates, and sorting transactions into
// categories. Read-only: nothing here can move money. Owners and admins only
// (checked here and again by the database).
// =============================================================================
import "server-only";
import { withUser, type Db } from "@/lib/db";
import type { Session } from "@/lib/session";
import { canRemember, DEFAULT_CATEGORIES, merchantKey, suggestCategory } from "@/lib/bank-sorting";
import { bankProvider, bankProviderById, BankSignInNeeded, banksConfigured, demoAllowed, type BankProvider, type BankTxn } from "@/lib/banks";
import { openToken, sealToken } from "@/lib/banks/token";
import { audit } from "@/server/audit";
import { canManageSettings, requirePermission } from "@/server/permissions";
import type { Prisma } from "@/generated/prisma/client";

/** Runs database work as the signed-in person, or as the daily task. */
type Run = <T>(work: (db: Db) => Promise<T>) => Promise<T>;
const runAs = (session: Session): Run => (work) => withUser(session.userId, work);

async function ensureCategories(db: Db, companyId: string) {
  await db.bankCategory.createMany({ data: DEFAULT_CATEGORIES.map((c, i) => ({ ...c, companyId, sortOrder: i })), skipDuplicates: true });
}

// -------------------------------------------------------------- connecting ---

export async function listBanks(session: Session) {
  requirePermission(canManageSettings(session));
  const connections = await withUser(session.userId, (db) =>
    db.bankConnection.findMany({
      where: { companyId: session.company.id, status: { not: "DISCONNECTED" } },
      orderBy: { createdAt: "asc" },
      // The access key is deliberately not in this list.
      select: {
        id: true, provider: true, institutionName: true, status: true, lastSyncedAt: true, lastProblem: true,
        accounts: { orderBy: { name: "asc" }, select: { id: true, name: true, mask: true, type: true, balanceCents: true, included: true } },
      },
    }),
  );
  return { connections, ready: banksConfigured(), demo: demoAllowed() && !connections.some((c) => c.provider === "demo") };
}

async function loadConnection(run: Run, companyId: string, id: string) {
  const c = await run((db) => db.bankConnection.findFirst({ where: { id, companyId, status: { not: "DISCONNECTED" } } }));
  if (!c?.accessTokenEnc) throw new Error("Bank connection not found.");
  // The made-up bank has no secret to protect.
  return { ...c, token: c.provider === "demo" ? c.accessTokenEnc : openToken(c.accessTokenEnc, companyId) };
}

/** Pass for the bank sign-in window; with an id, to sign in to that bank again. */
export async function bankLinkToken(session: Session, connectionId: string | null) {
  requirePermission(canManageSettings(session));
  if (!banksConfigured()) throw new Error("The bank connection isn't set up yet.");
  if (!connectionId) return bankProvider().linkToken(session.company.id);
  const c = await loadConnection(runAs(session), session.company.id, connectionId);
  return bankProviderById(c.provider).linkToken(session.company.id, c.token);
}

async function saveConnection(session: Session, provider: BankProvider, publicToken: string) {
  const companyId = session.company.id;
  const run = runAs(session);
  const { accessToken, itemId, institutionId, institutionName } = await provider.exchange(publicToken);
  let id: string;
  try {
    const accounts = await provider.accounts(accessToken);
    const sealed = provider.id === "demo" ? accessToken : sealToken(accessToken, companyId);
    id = await run(async (db) => {
      const same = await db.bankAccount.findFirst({
        where: { companyId, connection: { status: { not: "DISCONNECTED" }, institutionId }, OR: accounts.map((a) => ({ mask: a.mask, name: a.name })) },
      });
      if (same) throw new Error("That bank account is already connected.");
      await ensureCategories(db, companyId);
      const c = await db.bankConnection.create({
        data: {
          companyId, provider: provider.id, providerItemId: itemId || accessToken, accessTokenEnc: sealed, institutionId, institutionName,
          accounts: { create: accounts.map((a) => ({ companyId, providerAccountId: a.id, name: a.name, mask: a.mask, type: a.type, balanceCents: a.balanceCents })) },
        },
      });
      await audit(db, session, { action: "create", entityType: "BankConnection", entityId: c.id, after: { bank: institutionName, accounts: accounts.length } });
      return c.id;
    });
  } catch (e) {
    // Don't leave a live connection behind that nothing in the app knows about.
    await provider.disconnect(accessToken).catch(() => {});
    throw e;
  }
  return id;
}

/** After the owner signed in to the bank. Returns how many transactions came in. */
export async function connectBank(session: Session, publicToken: string) {
  requirePermission(canManageSettings(session));
  if (!banksConfigured()) throw new Error("The bank connection isn't set up yet.");
  const id = await saveConnection(session, bankProvider(), publicToken);
  // Connected either way; a first update that fails is shown on the page and tried again.
  return syncBank(runAs(session), session.company.id, id).catch(() => null);
}

export async function connectDemoBank(session: Session) {
  requirePermission(canManageSettings(session));
  const id = await saveConnection(session, bankProviderById("demo"), "");
  // Connected either way; a first update that fails is shown on the page and tried again.
  return syncBank(runAs(session), session.company.id, id).catch(() => null);
}

/** Stops access for good. Transactions stay, except the made-up bank's. */
export async function disconnectBank(session: Session, id: string) {
  requirePermission(canManageSettings(session));
  const run = runAs(session);
  const c = await loadConnection(run, session.company.id, id);
  await bankProviderById(c.provider).disconnect(c.token);
  await run(async (db) => {
    await db.bankConnection.update({ where: { id }, data: { status: "DISCONNECTED", accessTokenEnc: null, lastProblem: null } });
    if (c.provider === "demo") await db.bankTransaction.updateMany({ where: { companyId: c.companyId, account: { connectionId: id } }, data: { removedAt: new Date() } });
    await audit(db, session, { action: "archive", entityType: "BankConnection", entityId: id, after: { bank: c.institutionName } });
  });
}

export async function setAccountIncluded(session: Session, accountId: string, included: boolean) {
  requirePermission(canManageSettings(session));
  await withUser(session.userId, async (db) => {
    const r = await db.bankAccount.updateMany({ where: { id: accountId, companyId: session.company.id }, data: { included } });
    if (r.count === 0) throw new Error("Bank account not found.");
    await audit(db, session, { action: "update", entityType: "BankAccount", entityId: accountId, after: { included } });
  });
}

// ----------------------------------------------------------------- updates ---

/** Fetches what's new from one bank. Bank calls happen outside the database work. */
export async function syncBank(run: Run, companyId: string, connectionId: string): Promise<number> {
  const c = await loadConnection(run, companyId, connectionId);
  const provider = bankProviderById(c.provider);
  try {
    const accounts = await provider.accounts(c.token);
    const changes = await provider.changes(c.token, c.cursor);
    return await run(async (db) => {
      for (const a of accounts) {
        const seen = { name: a.name, mask: a.mask, type: a.type, balanceCents: a.balanceCents };
        await db.bankAccount.upsert({ where: { providerAccountId: a.id }, update: seen, create: { ...seen, companyId, connectionId, providerAccountId: a.id } });
      }
      const added = await saveChanges(db, companyId, connectionId, changes);
      await db.bankConnection.update({ where: { id: connectionId }, data: { cursor: changes.cursor, lastSyncedAt: new Date(), status: "ACTIVE", lastProblem: null } });
      return added;
    });
  } catch (e) {
    const signIn = e instanceof BankSignInNeeded;
    await run((db) =>
      db.bankConnection.update({
        where: { id: connectionId },
        data: { ...(signIn ? { status: "NEEDS_SIGN_IN" as const } : {}), lastProblem: signIn ? "The bank wants you to sign in again." : "The last update didn't work. The app tries again every day." },
      }),
    );
    throw e;
  }
}

async function saveChanges(db: Db, companyId: string, connectionId: string, ch: { added: BankTxn[]; modified: BankTxn[]; removed: string[] }) {
  const accounts = await db.bankAccount.findMany({ where: { connectionId }, select: { id: true, providerAccountId: true, name: true, mask: true } });
  const accountId = new Map(accounts.map((a) => [a.providerAccountId, a.id]));
  const byKey = new Map((await db.bankCategory.findMany({ where: { companyId } })).map((x) => [x.key, x.id]));
  const rules = new Map((await db.bankRule.findMany({ where: { companyId } })).map((r) => [`${r.moneyIn}:${r.merchantKey}`, r.categoryId]));
  // A pending payment someone already sorted keeps its category when it becomes final.
  const pendingIds = ch.added.map((t) => t.replacesId).filter((x): x is string => Boolean(x));
  const earlier = new Map((await db.bankTransaction.findMany({ where: { companyId, providerTxnId: { in: pendingIds }, sortedBy: "HAND" } })).map((t) => [t.providerTxnId, t.categoryId]));

  const facts = (t: BankTxn) => ({
    date: new Date(`${t.date}T00:00:00Z`), amountCents: t.amountCents, description: t.merchant || t.description, merchantKey: merchantKey(t.merchant, t.description), pending: t.pending,
  });
  const sort = (t: BankTxn): Pick<Prisma.BankTransactionCreateManyInput, "categoryId" | "sortedBy"> => {
    const before = t.replacesId ? earlier.get(t.replacesId) : undefined;
    if (before) return { categoryId: before, sortedBy: "HAND" };
    const rule = rules.get(`${t.amountCents > 0}:${merchantKey(t.merchant, t.description)}`);
    if (rule) return { categoryId: rule, sortedBy: "RULE" };
    const auto = byKey.get(suggestCategory(t) ?? "");
    return auto ? { categoryId: auto, sortedBy: "AUTO" } : { categoryId: null, sortedBy: null };
  };

  const rows = ch.added.flatMap((t) => {
    const account = accountId.get(t.accountId);
    return account ? [{ companyId, accountId: account, providerTxnId: t.id, ...facts(t), ...sort(t) }] : [];
  });
  let added = 0;
  // Getting the same transaction twice is harmless: its id is unique.
  for (let i = 0; i < rows.length; i += 1000) added += (await db.bankTransaction.createMany({ data: rows.slice(i, i + 1000), skipDuplicates: true })).count;
  for (const t of ch.modified) await db.bankTransaction.updateMany({ where: { companyId, providerTxnId: t.id }, data: facts(t) });
  if (ch.removed.length) await db.bankTransaction.updateMany({ where: { companyId, providerTxnId: { in: ch.removed } }, data: { removedAt: new Date() } });

  // Connected again after a disconnect: the bank sends the same history with
  // new ids, so the old copy of those dates stops counting.
  if (rows.length)
    for (const a of accounts) {
      const first = await db.bankTransaction.aggregate({ where: { accountId: a.id, removedAt: null }, _min: { date: true } });
      if (!first._min.date) continue;
      const institution = (await db.bankConnection.findUniqueOrThrow({ where: { id: connectionId }, select: { institutionId: true } })).institutionId;
      await db.bankTransaction.updateMany({
        where: { companyId, removedAt: null, date: { gte: first._min.date }, account: { name: a.name, mask: a.mask, connection: { status: "DISCONNECTED", institutionId: institution } } },
        data: { removedAt: new Date() },
      });
    }
  return added;
}

export async function syncBankNow(session: Session, id: string) {
  requirePermission(canManageSettings(session));
  return syncBank(runAs(session), session.company.id, id);
}

/** Daily task: every connected bank. One bank's problem doesn't stop the rest. */
export async function syncAllBanks(run: Run) {
  const list = await run((db) => db.bankConnection.findMany({ where: { status: "ACTIVE", ...(demoAllowed() ? {} : { provider: { not: "demo" } }) }, select: { id: true, companyId: true } }));
  let failed = 0;
  for (const c of list) {
    try {
      await syncBank(run, c.companyId, c.id);
    } catch (e) {
      failed++;
      console.error("Bank update failed:", e instanceof Error ? e.message : e);
    }
  }
  return { banks: list.length, failed };
}

// ----------------------------------------------------------------- sorting ---

export type TxnFilter = { show: string; q?: string; from?: string; to?: string };
const LIMIT = 200;

/** Transactions that count: not taken back by the bank, in an included account. */
export const countedTxns = (companyId: string): Prisma.BankTransactionWhereInput => ({ companyId, removedAt: null, account: { included: true } });

export async function listTransactions(session: Session, f: TxnFilter) {
  requirePermission(canManageSettings(session));
  const companyId = session.company.id;
  return withUser(session.userId, async (db) => {
    const categories = await db.bankCategory.findMany({ where: { companyId }, orderBy: { sortOrder: "asc" }, select: { id: true, key: true, name: true, treatment: true } });
    const base = countedTxns(companyId);
    const category = categories.find((c) => c.key === f.show);
    const where: Prisma.BankTransactionWhereInput = {
      ...base,
      ...(category ? { categoryId: category.id } : f.show === "all" ? {} : { categoryId: null }),
      ...(f.q?.trim() ? { description: { contains: f.q.trim(), mode: "insensitive" } } : {}),
      ...(f.from && f.to ? { date: { gte: new Date(`${f.from}T00:00:00Z`), lte: new Date(`${f.to}T00:00:00Z`) } } : {}),
    };
    const items = await db.bankTransaction.findMany({
      where, orderBy: [{ date: "desc" }, { id: "desc" }], take: LIMIT,
      select: { id: true, date: true, amountCents: true, description: true, pending: true, categoryId: true, sortedBy: true, account: { select: { name: true, mask: true } } },
    });
    const total = await db.bankTransaction.count({ where });
    const unsorted = await db.bankTransaction.count({ where: { ...base, categoryId: null } });
    return { items, total, unsorted, categories, connected: (await db.bankAccount.count({ where: { companyId } })) > 0 };
  });
}

/**
 * Puts a transaction in a category, and does the same for others from the same
 * business that nobody sorted by hand. Returns how many others changed.
 */
export async function sortTransaction(session: Session, id: string, categoryId: string) {
  requirePermission(canManageSettings(session));
  const companyId = session.company.id;
  return withUser(session.userId, async (db) => {
    const t = await db.bankTransaction.findFirst({ where: { id, companyId } });
    if (!t) throw new Error("Bank transaction not found.");
    if (!(await db.bankCategory.findFirst({ where: { id: categoryId, companyId } }))) throw new Error("Category not found.");
    await db.bankTransaction.update({ where: { id }, data: { categoryId, sortedBy: "HAND" } });
    if (!canRemember(t.merchantKey)) return 0;
    const moneyIn = t.amountCents > 0;
    await db.bankRule.upsert({
      where: { companyId_merchantKey_moneyIn: { companyId, merchantKey: t.merchantKey, moneyIn } },
      update: { categoryId },
      create: { companyId, merchantKey: t.merchantKey, moneyIn, categoryId },
    });
    const others = await db.bankTransaction.updateMany({
      where: {
        companyId, id: { not: id }, merchantKey: t.merchantKey, amountCents: moneyIn ? { gt: 0 } : { lte: 0 },
        AND: [{ OR: [{ sortedBy: null }, { sortedBy: { not: "HAND" } }] }, { OR: [{ categoryId: null }, { categoryId: { not: categoryId } }] }],
      },
      data: { categoryId, sortedBy: "RULE" },
    });
    return others.count;
  });
}
