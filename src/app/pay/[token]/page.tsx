// The customer's invoice: "view and pay". Reached only through the secret link
// in the invoice email. No login; shows only this one invoice.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatDate, formatMoney, formatPhone } from "@/lib/format";
import { confirmCheckout, getPublicInvoice } from "@/server/public-invoices";
import { payAction } from "./actions";
import { PayButton } from "./pay-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false } };

export default async function PayPage({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ paid?: string; session?: string }>;
}) {
  const { token } = await params;
  const { paid, session } = await searchParams;
  // Coming back from the payment page: update the invoice straight away.
  if (paid && session) await confirmCheckout(token, session);
  const inv = await getPublicInvoice(token);
  if (!inv) notFound();

  const methods = inv.methods.map((m) => (m === "BANK" ? "bank account" : "card")).join(" or ");
  const contact = [inv.phone ? `call ${formatPhone(inv.phone)}` : null, inv.email ? `email ${inv.email}` : null].filter(Boolean).join(" or ");

  return (
    <main className="mx-auto min-h-screen max-w-xl px-4 py-8 sm:py-12">
      <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">{inv.brand}</p>
        <h1 className="mt-1 text-2xl font-semibold text-zinc-900 dark:text-zinc-50">Invoice {inv.number}</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          For {inv.customerName}
          {inv.project ? ` · ${inv.project.name}` : ""} · Issued {formatDate(inv.issueDate)}
        </p>

        {inv.testMode && inv.status === "OPEN" && (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            Test mode: no real money will be charged.
          </p>
        )}

        <ul className="mt-5 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
          {inv.lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-4 py-2">
              <span className="text-zinc-800 dark:text-zinc-200">
                {l.description}
                {l.periodStart && l.periodEnd && (
                  <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                    {formatDate(l.periodStart)} – {formatDate(l.periodEnd)}
                  </span>
                )}
              </span>
              <span className="tabular-nums text-zinc-900 dark:text-zinc-100">{formatMoney(l.amountCents)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-zinc-200 pt-3 text-sm dark:border-zinc-800">
          {inv.taxCents !== 0 && (
            <div className="flex justify-between">
              <dt className="text-zinc-600 dark:text-zinc-400">{inv.taxIncluded ? "Includes sales tax" : "Sales tax"}</dt>
              <dd className="tabular-nums">{formatMoney(inv.taxCents)}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt className="text-zinc-600 dark:text-zinc-400">Total</dt>
            <dd className="tabular-nums">{formatMoney(inv.totalCents)}</dd>
          </div>
          {inv.paidCents > 0 && (
            <div className="flex justify-between">
              <dt className="text-zinc-600 dark:text-zinc-400">Paid</dt>
              <dd className="tabular-nums">−{formatMoney(inv.paidCents)}</dd>
            </div>
          )}
          {inv.status === "OPEN" && (
            <div className="flex justify-between text-base font-semibold text-zinc-900 dark:text-zinc-50">
              <dt>Amount due by {formatDate(inv.dueDate)}</dt>
              <dd className="tabular-nums">{formatMoney(inv.balanceCents)}</dd>
            </div>
          )}
        </dl>

        <div className="mt-6">
          {inv.status === "PAID" ? (
            <p className="rounded-xl bg-emerald-50 px-4 py-3 text-center font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              ✓ Paid – thank you!
            </p>
          ) : inv.status === "VOID" ? (
            <p className="rounded-xl bg-zinc-100 px-4 py-3 text-center text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">This invoice was cancelled. Nothing is due.</p>
          ) : inv.paymentPendingAt ? (
            <p className="rounded-xl bg-sky-50 px-4 py-3 text-center text-sky-900 dark:bg-sky-950 dark:text-sky-200">
              Thank you – your bank payment is on its way. Bank payments take a few business days to clear; you don&apos;t need to do anything else.
            </p>
          ) : inv.canPayOnline ? (
            <>
              <PayButton action={payAction.bind(null, token)} label={`Pay ${formatMoney(inv.balanceCents)}`} />
              <p className="mt-2 text-center text-xs text-zinc-600 dark:text-zinc-400">
                Pay by {methods} on a secure payment page. {inv.methods.includes("BANK") ? "Paying by bank account helps us keep prices low." : ""}
              </p>
            </>
          ) : (
            <p className="rounded-xl bg-zinc-100 px-4 py-3 text-center text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              To pay this invoice, please {contact || "contact us"}.
            </p>
          )}
        </div>

        {inv.notes && <p className="mt-6 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{inv.notes}</p>}
        <p className="mt-6 text-sm text-zinc-600 dark:text-zinc-400">Questions? {contact ? `Please ${contact}.` : "Reply to the invoice email."}</p>
        {inv.company.invoiceFooter && <p className="mt-4 whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">{inv.company.invoiceFooter}</p>}
      </div>
    </main>
  );
}
