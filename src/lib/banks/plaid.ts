// =============================================================================
// Plaid (https://plaid.com), used through its web API – no extra library.
// Settings (secret, never in GitHub):
//   PLAID_CLIENT_ID, PLAID_SECRET
//   PLAID_ENV – "sandbox" (made-up banks) or "production" (real banks)
// The owner signs in to the bank in Plaid's own window: bank passwords never
// touch this app. We only ever ask for "transactions", which is read-only.
// =============================================================================
import "server-only";
import { BankSignInNeeded, type BankProvider, type BankTxn } from "./types";

export const plaidConfigured = () => Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);

class PlaidError extends Error {
  constructor(readonly code: string) {
    super(`The bank connection service reported a problem (${code}).`);
  }
}

async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
  if (!plaidConfigured()) throw new Error("The bank connection isn't set up yet.");
  const host = process.env.PLAID_ENV === "production" ? "production" : "sandbox";
  const res = await fetch(`https://${host}.plaid.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "PLAID-CLIENT-ID": process.env.PLAID_CLIENT_ID!, "PLAID-SECRET": process.env.PLAID_SECRET! },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error_code?: string };
  if (!res.ok) {
    if (json.error_code === "ITEM_LOGIN_REQUIRED") throw new BankSignInNeeded();
    throw new PlaidError(json.error_code ?? String(res.status));
  }
  return json;
}

type PlaidTxn = {
  transaction_id: string;
  account_id: string;
  date: string;
  amount: number;
  name: string | null;
  merchant_name: string | null;
  pending: boolean;
  pending_transaction_id: string | null;
  personal_finance_category: { primary: string; detailed: string } | null;
};
type SyncPage = { added: PlaidTxn[]; modified: PlaidTxn[]; removed: { transaction_id: string }[]; next_cursor: string; has_more: boolean };

/** Plaid counts money going out as above zero; we turn that around. */
export function fromPlaid(t: PlaidTxn): BankTxn {
  return {
    id: t.transaction_id,
    accountId: t.account_id,
    date: t.date,
    amountCents: 0 - Math.round(t.amount * 100),
    description: t.name || t.merchant_name || "No description",
    merchant: t.merchant_name,
    category: t.personal_finance_category?.detailed ?? null,
    pending: t.pending,
    replacesId: t.pending_transaction_id,
  };
}

export const plaidProvider: BankProvider = {
  id: "plaid",
  async linkToken(companyId, accessToken) {
    const r = await call<{ link_token: string }>("/link/token/create", {
      client_name: "White Box Platform",
      language: "en",
      country_codes: ["US"],
      user: { client_user_id: companyId }, // a random id, no names or emails
      ...(accessToken ? { access_token: accessToken } : { products: ["transactions"], transactions: { days_requested: 730 } }),
    });
    return r.link_token;
  },
  async exchange(publicToken) {
    const r = await call<{ access_token: string; item_id: string }>("/item/public_token/exchange", { public_token: publicToken });
    const { item } = await call<{ item: { institution_id: string | null; institution_name?: string | null } }>("/item/get", { access_token: r.access_token });
    return { accessToken: r.access_token, itemId: r.item_id, institutionId: item.institution_id, institutionName: item.institution_name || "Bank" };
  },
  async accounts(accessToken) {
    const r = await call<{ accounts: { account_id: string; name: string; mask: string | null; type: string; balances: { current: number | null } }[] }>("/accounts/get", { access_token: accessToken });
    return r.accounts.map((a) => ({ id: a.account_id, name: a.name, mask: a.mask, type: a.type, balanceCents: a.balances.current === null ? null : Math.round(a.balances.current * 100) }));
  },
  async changes(accessToken, start) {
    for (let attempt = 1; ; attempt++) {
      const out = { added: [] as BankTxn[], modified: [] as BankTxn[], removed: [] as string[], cursor: start };
      try {
        for (;;) {
          const page = await call<SyncPage>("/transactions/sync", { access_token: accessToken, count: 500, ...(out.cursor ? { cursor: out.cursor } : {}) });
          out.added.push(...page.added.map(fromPlaid));
          out.modified.push(...page.modified.map(fromPlaid));
          out.removed.push(...page.removed.map((r) => r.transaction_id));
          out.cursor = page.next_cursor || null; // empty while the bank is still sending history
          if (!page.has_more) return out;
        }
      } catch (e) {
        // The list changed while we were reading it: start again from the beginning.
        if (attempt < 3 && e instanceof PlaidError && e.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") continue;
        throw e;
      }
    }
  },
  async disconnect(accessToken) {
    await call("/item/remove", { access_token: accessToken });
  },
};
