// =============================================================================
// Stripe (https://stripe.com), used through its web API – no extra library.
// Settings (secret, never in GitHub):
//   STRIPE_SECRET_KEY      – sk_test_... (test mode) or sk_live_... (real money)
//   STRIPE_WEBHOOK_SECRET  – whsec_...  (lets us check messages really come from Stripe)
// Customers pay on Stripe's own hosted page (Checkout): card numbers and bank
// details never touch this app.
// =============================================================================
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { CheckoutRequest, PaymentOutcome, PaymentProvider } from "./types";

const API = "https://api.stripe.com/v1";

function key() {
  const k = process.env.STRIPE_SECRET_KEY;
  if (!k) throw new Error("Online payments aren't set up yet.");
  return k;
}

/** Stripe's API takes form fields like line_items[0][price_data][currency]=usd. */
function form(fields: Record<string, string | number | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== "") p.append(k, String(v));
  return p;
}

async function call<T>(path: string, init: { method?: string; body?: URLSearchParams } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${key()}`, ...(init.body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: init.body,
    signal: AbortSignal.timeout(20000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Payment service error: ${body.error?.message ?? res.status}`);
  return body;
}

type Session = {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid" | "no_payment_required";
  amount_total: number | null;
  payment_intent: string | { id: string } | null;
  metadata: Record<string, string> | null;
};

function outcomeFor(s: Session, kind: PaymentOutcome["kind"], method: PaymentOutcome["method"]): PaymentOutcome | null {
  const invoiceId = s.metadata?.invoiceId;
  const companyId = s.metadata?.companyId;
  if (!invoiceId || !companyId) return null; // not one of ours
  const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
  return { kind, invoiceId, companyId, amountCents: s.amount_total ?? 0, method, reference: pi ?? s.id };
}

/** A finished session: card payments are "paid" at once; bank payments start as "unpaid" (clearing). */
function completedOutcome(s: Session) {
  if (s.status !== "complete") return null;
  return s.payment_status === "paid" ? outcomeFor(s, "paid", "CARD") : outcomeFor(s, "processing", "BANK");
}

/** Checks the Stripe-Signature header (HMAC-SHA256 of "timestamp.body"). Exported for tests. */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string, toleranceSec = 300, now = Date.now()) {
  if (!header) throw new Error("Missing signature");
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || sigs.length === 0) throw new Error("Bad signature header");
  if (Math.abs(now / 1000 - Number(t)) > toleranceSec) throw new Error("Signature too old");
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  const ok = sigs.some((s) => {
    const got = Buffer.from(s, "hex");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) throw new Error("Signature doesn't match");
}

export const stripeProvider: PaymentProvider = {
  id: "stripe",
  name: "Stripe",

  configured() {
    return Boolean(process.env.STRIPE_SECRET_KEY);
  },

  testMode() {
    return (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_") || (process.env.STRIPE_SECRET_KEY ?? "").startsWith("rk_test_");
  },

  async createCheckout(req: CheckoutRequest) {
    const fields: Record<string, string | number | null> = {
      mode: "payment",
      success_url: req.successUrl.replace("{SESSION_ID}", "{CHECKOUT_SESSION_ID}"),
      cancel_url: req.cancelUrl,
      client_reference_id: req.invoiceId,
      customer_email: req.customerEmail,
      "line_items[0][quantity]": 1,
      "line_items[0][price_data][currency]": req.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": req.amountCents,
      "line_items[0][price_data][product_data][name]": `Invoice ${req.invoiceNumber}`,
      "line_items[0][price_data][product_data][description]": req.description.slice(0, 500),
      "metadata[invoiceId]": req.invoiceId,
      "metadata[companyId]": req.companyId,
      "payment_intent_data[metadata][invoiceId]": req.invoiceId,
      "payment_intent_data[metadata][companyId]": req.companyId,
      "payment_intent_data[description]": `Invoice ${req.invoiceNumber}`,
    };
    // Stripe now chooses the payment methods from the Dashboard
    // (Settings → Payment methods). If the company turned one of ours off,
    // hide it on this page.
    const excluded = [
      ...(req.methods.includes("CARD") ? [] : ["card"]),
      ...(req.methods.includes("BANK") ? [] : ["us_bank_account"]),
    ];
    excluded.forEach((t, i) => {
      fields[`excluded_payment_method_types[${i}]`] = t;
    });
    const s = await call<Session>("/checkout/sessions", { method: "POST", body: form(fields) });
    if (!s.url) throw new Error("Payment service didn't return a payment page.");
    return { url: s.url, sessionId: s.id };
  },

  async checkoutOutcome(sessionId: string) {
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
    const s = await call<Session>(`/checkout/sessions/${sessionId}`);
    return completedOutcome(s);
  },

  async parseWebhook(rawBody: string, headers: Headers) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new Error("Webhook secret isn't set");
    verifyStripeSignature(rawBody, headers.get("stripe-signature"), secret);
    const event = JSON.parse(rawBody) as { type: string; data: { object: Session } };
    const s = event.data.object;
    switch (event.type) {
      case "checkout.session.completed":
        return completedOutcome(s);
      case "checkout.session.async_payment_succeeded":
        return outcomeFor(s, "paid", "BANK");
      case "checkout.session.async_payment_failed":
        return outcomeFor(s, "failed", "BANK");
      default:
        return null;
    }
  },
};
