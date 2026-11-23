// =============================================================================
// The payment-provider "plug". The rest of the app only uses these types and
// getPaymentProvider() – never Stripe (or any other company) directly – so
// switching providers later means writing one new file like ./stripe.ts.
// =============================================================================

export type PayMethod = "CARD" | "BANK";

export type CheckoutRequest = {
  invoiceId: string;
  companyId: string;
  invoiceNumber: string;
  description: string; // shown on the provider's payment page
  amountCents: number;
  currency: string; // "USD"
  customerEmail: string | null;
  methods: PayMethod[];
  successUrl: string; // may contain {SESSION_ID}, replaced by the provider's own placeholder
  cancelUrl: string;
};

/** What happened with a payment, in provider-neutral terms. */
export type PaymentOutcome = {
  kind: "paid" | "processing" | "failed";
  invoiceId: string;
  companyId: string;
  amountCents: number;
  method: PayMethod;
  /** The provider's id for this payment (same id for "processing" and later "paid"). */
  reference: string;
};

export interface PaymentProvider {
  /** Short name stored with each payment, e.g. "stripe". */
  readonly id: string;
  /** Display name for screens, e.g. "Stripe". */
  readonly name: string;
  /** True when its secret keys are set. */
  configured(): boolean;
  /** True when using test keys (no real money). */
  testMode(): boolean;
  /** Starts a hosted payment page; returns where to send the customer. */
  createCheckout(req: CheckoutRequest): Promise<{ url: string; sessionId: string }>;
  /** Looks up a finished payment page (when the customer comes back). */
  checkoutOutcome(sessionId: string): Promise<PaymentOutcome | null>;
  /**
   * Checks a webhook really came from the provider (signature) and turns it
   * into an outcome. Throws if the signature is wrong; returns null for
   * events we don't use.
   */
  parseWebhook(rawBody: string, headers: Headers): Promise<PaymentOutcome | null>;
}
