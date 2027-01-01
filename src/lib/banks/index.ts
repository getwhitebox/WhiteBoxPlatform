import "server-only";
import { demoProvider } from "./demo";
import { plaidConfigured, plaidProvider } from "./plaid";
import { tokenKeyConfigured } from "./token";
import type { BankProvider } from "./types";

export const demoAllowed = () => process.env.NODE_ENV !== "production";
export const banksConfigured = () => plaidConfigured() && tokenKeyConfigured();
/** The service used for new real connections. */
export const bankProvider = (): BankProvider => plaidProvider;

export function bankProviderById(id: string): BankProvider {
  if (id === "plaid") return plaidProvider;
  if (id === "demo" && demoAllowed()) return demoProvider;
  throw new Error("That bank connection isn't available here.");
}
export { BankSignInNeeded, type BankProvider, type BankTxn } from "./types";
