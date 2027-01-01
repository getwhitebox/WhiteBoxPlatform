// What any bank connection service must be able to do. Plaid today; another
// one only needs a new file next to plaid.ts.
export type BankAccountInfo = { id: string; name: string; mask: string | null; type: string; balanceCents: number | null };
export type BankTxn = {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  amountCents: number; // above zero = money in
  description: string;
  merchant: string | null;
  category: string | null; // the service's own detailed category
  pending: boolean;
  replacesId: string | null; // the pending version this one replaces
};
export type BankChanges = { added: BankTxn[]; modified: BankTxn[]; removed: string[]; cursor: string | null };

export interface BankProvider {
  id: string;
  /** Short-lived pass for the service's own sign-in window. With accessToken: sign in again. */
  linkToken(companyId: string, accessToken?: string): Promise<string>;
  exchange(publicToken: string): Promise<{ accessToken: string; itemId: string; institutionId: string | null; institutionName: string }>;
  accounts(accessToken: string): Promise<BankAccountInfo[]>;
  changes(accessToken: string, cursor: string | null): Promise<BankChanges>;
  disconnect(accessToken: string): Promise<void>;
}

/** The bank wants its customer to sign in again. */
export class BankSignInNeeded extends Error {
  constructor() {
    super("Your bank wants you to sign in again.");
  }
}
