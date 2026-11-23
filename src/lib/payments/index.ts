// Picks the payment provider. Today: Stripe. To switch, add a provider file
// next to stripe.ts and choose it here (or with PAYMENT_PROVIDER).
import "server-only";
import { stripeProvider } from "./stripe";
import type { PaymentProvider } from "./types";

const PROVIDERS: Record<string, PaymentProvider> = {
  stripe: stripeProvider,
};

export function getPaymentProvider(): PaymentProvider {
  return PROVIDERS[process.env.PAYMENT_PROVIDER ?? "stripe"] ?? stripeProvider;
}

/** Look up the provider that took an earlier payment (for webhooks). */
export function paymentProviderById(id: string): PaymentProvider | null {
  return PROVIDERS[id] ?? null;
}

export type { PaymentProvider, PaymentOutcome, PayMethod } from "./types";
