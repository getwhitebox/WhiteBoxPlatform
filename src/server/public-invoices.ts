// =============================================================================
// The customer's "view and pay" page (/pay/<token>). Nobody is signed in, so
// this uses the system connection – but ONLY ever looks up the single invoice
// whose secret link token was given, and only returns what the customer needs
// to see. Card and bank details are entered on the payment provider's own page.
// =============================================================================
import "server-only";
import { systemDb } from "@/lib/system-db";
import { appUrl } from "@/lib/app-url";
import { getPaymentProvider, type PayMethod } from "@/lib/payments";
import { applyOutcome } from "@/server/billing";

const TOKEN = /^[A-Za-z0-9_-]{32}$/;

async function findByToken(token: string) {
  if (!TOKEN.test(token)) return null;
  return systemDb().invoice.findUnique({
    where: { payToken: token },
    select: {
      id: true, companyId: true, number: true, status: true, issueDate: true, dueDate: true,
      subtotalCents: true, taxCents: true, taxIncluded: true, totalCents: true, paidCents: true, paymentPendingAt: true, paymentPendingMethod: true, notes: true,
      customer: { select: { displayName: true, email: true } },
      project: { select: { name: true } },
      lines: { where: { voidedAt: null }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, description: true, amountCents: true, periodStart: true, periodEnd: true } },
      company: {
        select: {
          name: true, currency: true, reminderPhone: true, reminderReplyTo: true, invoiceFooter: true, payByCard: true, payByBank: true,
          brands: { where: { isDefault: true, archivedAt: null }, take: 1, select: { name: true, phone: true, email: true } },
        },
      },
    },
  });
}

export async function getPublicInvoice(token: string) {
  const inv = await findByToken(token);
  if (!inv) return null;
  const provider = getPaymentProvider();
  const methods: PayMethod[] = [...(inv.company.payByCard ? (["CARD"] as const) : []), ...(inv.company.payByBank ? (["BANK"] as const) : [])];
  const { companyId: _c, customer, ...rest } = inv;
  void _c;
  return {
    ...rest,
    customerName: customer.displayName,
    brand: inv.company.brands[0]?.name ?? inv.company.name,
    phone: inv.company.reminderPhone ?? inv.company.brands[0]?.phone ?? null,
    email: inv.company.reminderReplyTo ?? inv.company.brands[0]?.email ?? null,
    balanceCents: Math.max(0, inv.totalCents - inv.paidCents),
    canPayOnline: provider.configured() && methods.length > 0,
    testMode: provider.testMode(),
    methods,
  };
}

/** Starts the provider's payment page for the invoice's balance. Returns its address. */
export async function startCheckout(token: string) {
  const inv = await findByToken(token);
  if (!inv) throw new Error("Invoice not found.");
  if (inv.status !== "OPEN") throw new Error("This invoice is already paid or closed.");
  if (inv.paymentPendingAt) throw new Error("A bank payment for this invoice is already on its way.");
  const balance = inv.totalCents - inv.paidCents;
  if (balance <= 0) throw new Error("Nothing is due on this invoice.");
  const provider = getPaymentProvider();
  if (!provider.configured()) throw new Error("Online payment isn't available yet. Please contact us to pay.");
  const methods: PayMethod[] = [...(inv.company.payByCard ? (["CARD"] as const) : []), ...(inv.company.payByBank ? (["BANK"] as const) : [])];
  const base = `${appUrl()}/pay/${token}`;
  const { url } = await provider.createCheckout({
    invoiceId: inv.id,
    companyId: inv.companyId,
    invoiceNumber: inv.number,
    description: `${inv.company.brands[0]?.name ?? inv.company.name}${inv.project ? ` – ${inv.project.name}` : ""}`,
    amountCents: balance,
    currency: inv.company.currency,
    customerEmail: inv.customer.email,
    methods,
    successUrl: `${base}?paid=1&session={SESSION_ID}`,
    cancelUrl: base,
  });
  return url;
}

/**
 * When the customer comes back from the payment page, ask the provider how it
 * went (so the invoice updates at once, even before the webhook arrives).
 */
export async function confirmCheckout(token: string, sessionId: string) {
  const inv = await findByToken(token);
  if (!inv) return;
  const provider = getPaymentProvider();
  if (!provider.configured()) return;
  try {
    const outcome = await provider.checkoutOutcome(sessionId);
    // Only accept a result that belongs to THIS invoice.
    if (outcome && outcome.invoiceId === inv.id && outcome.companyId === inv.companyId) {
      await applyOutcome(systemDb(), provider.id, outcome);
    }
  } catch (e) {
    console.error("Couldn't confirm payment on return:", e instanceof Error ? e.message : e);
  }
}
