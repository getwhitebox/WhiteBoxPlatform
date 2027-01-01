// One invoice: charges, payments, and the office's actions (send, record a
// payment, add a charge, void).
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { PAYMENT_METHOD_LABELS, TAX_CATEGORY_LABELS } from "@/lib/labels";
import { longDay, receivedDay } from "@/lib/revenue";
import { payLink } from "@/lib/app-url";
import { emailConfigured } from "@/lib/email";
import { canBill, getInvoice } from "@/server/invoices";
import { todayIn } from "@/server/rentals";
import { Card, Details, PageHeader } from "@/components/ui";
import { addLineAction, recordPaymentAction, removeLineAction, sendInvoiceAction, voidInvoiceAction } from "../actions";
import { ActionButton, AddLineForm, CopyLinkButton, PaymentForm, SendForm, VoidForm } from "../invoice-forms";
import { InvoiceBadge } from "../invoice-badge";
import { LocalLinkNote } from "@/components/local-link-note";
import { textInvoiceAction } from "../../texts/actions";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  if (!canBill(session)) redirect("/");
  const inv = await getInvoice(session, id);
  if (!inv) notFound();
  const today = todayIn(session.company.timeZone);
  const balance = inv.totalCents - inv.paidCents;
  const live = inv.lines.filter((l) => !l.voidedAt);
  const removed = inv.lines.filter((l) => l.voidedAt);
  const editable = inv.status === "OPEN" && inv.paidCents === 0 && !inv.paymentPendingAt;

  return (
    <div className="space-y-4">
      <PageHeader
        back={{ href: "/invoices", label: "Invoices" }}
        title={`Invoice ${inv.number}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <InvoiceBadge inv={inv} today={today} />
            <span>
              {inv.customer.displayName}
              {inv.project ? ` · ${inv.project.name}` : ""}
            </span>
          </span>
        }
      />

      <Card title="Details">
        <Details
          items={[
            ["Customer", <Link key="c" href={`/customers/${inv.customer.id}`} className="underline">{inv.customer.displayName}</Link>],
            ["Job site", inv.project ? <Link key="s" href={`/sites/${inv.project.id}`} className="underline">{inv.project.name}</Link> : ""],
            ["Issued", formatDate(inv.issueDate)],
            ["Due", formatDate(inv.dueDate)],
            ["Emailed", inv.sentAt ? `${formatDateTime(inv.sentAt, session.company.timeZone)} to ${inv.sentTo}` : "Not yet"],
            ["Created", inv.createdByUserId ? "By the office" : "Automatically"],
            ["Paid", inv.paidAt ? formatDateTime(inv.paidAt, session.company.timeZone) : ""],
            ["Bank payment", inv.paymentPendingAt ? `Started ${formatDateTime(inv.paymentPendingAt, session.company.timeZone)} – clearing (usually 3–5 business days)` : ""],
            ["Voided", inv.voidedAt ? `${formatDateTime(inv.voidedAt, session.company.timeZone)}${inv.voidReason ? ` – ${inv.voidReason}` : ""}` : ""],
            ["Note to customer", inv.notes],
          ]}
        />
      </Card>

      <Card title="Charges">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-zinc-600 dark:text-zinc-400">
              <th className="pb-2 font-normal">Description</th>
              <th className="hidden pb-2 font-normal sm:table-cell">Tax as</th>
              <th className="pb-2 text-right font-normal">Amount</th>
              {editable && <th className="sr-only">Remove</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {live.map((l) => (
              <tr key={l.id}>
                <td className="py-2 pr-3 text-zinc-900 dark:text-zinc-100">
                  {l.description}
                  {l.periodStart && l.periodEnd && (
                    <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                      {formatDate(l.periodStart)} – {formatDate(l.periodEnd)}
                    </span>
                  )}
                  {l.rental && (
                    <Link href={`/rentals/${l.rental.id}`} className="block text-xs text-zinc-600 underline dark:text-zinc-400">
                      View rental
                    </Link>
                  )}
                </td>
                <td className="hidden py-2 pr-3 text-zinc-600 sm:table-cell dark:text-zinc-400">
                  {TAX_CATEGORY_LABELS[l.taxCategory]}
                  {(l.taxArea || l.taxCents !== 0) && (
                    <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                      {l.taxArea?.name ?? "No tax area"} {(l.taxRateMilli / 1000).toFixed(l.taxRateMilli % 10 ? 3 : 2)}%
                      {l.taxCents !== 0 ? ` · tax ${formatMoney(l.taxCents)}` : " · not taxed"}
                    </span>
                  )}
                </td>
                <td className="py-2 text-right tabular-nums text-zinc-900 dark:text-zinc-100">{formatMoney(l.amountCents)}</td>
                {editable && (
                  <td className="py-2 pl-3 text-right">
                    <ActionButton action={removeLineAction.bind(null, inv.id, l.id)} label="Remove" className={`text-xs underline text-zinc-600 dark:text-zinc-400`} confirm="Remove this charge from the invoice?" />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot className="text-zinc-900 dark:text-zinc-100">
            {inv.taxCents !== 0 && !inv.taxIncluded && (
              <>
                <tr>
                  <td className="pt-3 text-right text-zinc-600 dark:text-zinc-400 sm:col-span-2" colSpan={2}>Subtotal</td>
                  <td className="pt-3 text-right tabular-nums">{formatMoney(inv.subtotalCents)}</td>
                </tr>
                <tr>
                  <td className="text-right text-zinc-600 dark:text-zinc-400" colSpan={2}>Sales tax</td>
                  <td className="text-right tabular-nums">{formatMoney(inv.taxCents)}</td>
                </tr>
              </>
            )}
            <tr>
              <td className="pt-2 text-right font-medium" colSpan={2}>Total</td>
              <td className="pt-2 text-right font-semibold tabular-nums">{formatMoney(inv.totalCents)}</td>
            </tr>
            {inv.taxCents !== 0 && inv.taxIncluded && (
              <tr>
                <td className="text-right text-xs text-zinc-600 dark:text-zinc-400" colSpan={2}>Includes sales tax</td>
                <td className="text-right text-xs tabular-nums text-zinc-600 dark:text-zinc-400">{formatMoney(inv.taxCents)}</td>
              </tr>
            )}
            {inv.paidCents > 0 && (
              <tr>
                <td className="text-right text-zinc-600 dark:text-zinc-400" colSpan={2}>Paid</td>
                <td className="text-right tabular-nums">−{formatMoney(inv.paidCents)}</td>
              </tr>
            )}
            {inv.status === "OPEN" && (
              <tr>
                <td className="text-right font-medium" colSpan={2}>Balance due</td>
                <td className="text-right font-semibold tabular-nums">{formatMoney(balance)}</td>
              </tr>
            )}
          </tfoot>
        </table>
        {removed.length > 0 && (
          <p className="mt-3 text-xs text-zinc-600 dark:text-zinc-400">
            Removed: {removed.map((l) => `${l.description} (${formatMoney(l.amountCents)})`).join("; ")}
          </p>
        )}
        {editable && (
          <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <AddLineForm action={addLineAction.bind(null, inv.id)} />
          </div>
        )}
      </Card>

      {inv.status === "OPEN" && (
        <Card title="Send to the customer">
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            The email shows the charges and a <strong>View and pay</strong> button. Customers pay on a secure payment page by card or bank account.
          </p>
          <LocalLinkNote>The pay link only opens on this computer, not on a phone or for a customer.</LocalLinkNote>
          {emailConfigured() ? (
            <SendForm action={sendInvoiceAction.bind(null, inv.id)} defaultTo={inv.customer.email ?? ""} sentBefore={Boolean(inv.sentAt)} />
          ) : (
            <p className="text-sm text-amber-800 dark:text-amber-200">Email sending isn&apos;t set up on this site yet.</p>
          )}
          <div className="mt-4 space-y-1">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">Or text the pay link (customers who agreed to texts), or copy it:</p>
            <ActionButton action={textInvoiceAction.bind(null, inv.id)} label="Text pay link" busyLabel="Sending…" confirm="Text the pay link to this customer?" />
            <CopyLinkButton url={payLink(inv.payToken)} />
          </div>
        </Card>
      )}

      <Card title="Payments">
        {inv.payments.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">No payments yet.</p>
        ) : (
          <ul className="mb-3 space-y-1 text-sm">
            {inv.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap gap-x-3">
                <span className="font-medium tabular-nums">{formatMoney(p.amountCents)}</span>
                <span>{PAYMENT_METHOD_LABELS[p.method]}{p.provider ? ` (online)` : ""}</span>
                <span className="text-zinc-600 dark:text-zinc-400">{longDay(receivedDay(p.receivedAt, session.company.timeZone))}</span>
                {p.note && <span className="text-zinc-600 dark:text-zinc-400">· {p.note}</span>}
              </li>
            ))}
          </ul>
        )}
        {inv.status === "OPEN" && (
          <div className="mt-3">
            <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">Paid another way (check, cash, Square)? Record it here.</p>
            <PaymentForm action={recordPaymentAction.bind(null, inv.id)} balance={(balance / 100).toFixed(2)} today={today} />
          </div>
        )}
      </Card>

      {editable && (
        <Card title="Void this invoice">
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            For an invoice made by mistake. It stays on record but can&apos;t be paid. Invoices with a payment can&apos;t be voided.
          </p>
          <VoidForm action={voidInvoiceAction.bind(null, inv.id)} />
        </Card>
      )}
    </div>
  );
}
