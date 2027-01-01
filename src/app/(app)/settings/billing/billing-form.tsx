"use client";
import { useActionState } from "react";
import { FieldGroup, FormError, TextArea, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export type BillingInitial = {
  invoicePrefix: string;
  nextInvoiceNumber: number;
  billingAutoCreate: boolean;
  billingDaysBefore: number;
  billingAutoSend: boolean;
  firstInvoiceLabel: string;
  taxRateBps: number;
  taxRentals: boolean;
  taxServices: boolean;
  taxIncluded: boolean;
  payByCard: boolean;
  payByBank: boolean;
  invoiceFooter: string | null;
};

function Check({ name, checked, children }: { name: string; checked: boolean; children: React.ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm text-zinc-800 dark:text-zinc-200">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1" />
      <span>{children}</span>
    </label>
  );
}

export function BillingSettingsForm({ action, initial }: { action: Action; initial: BillingInitial }) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = state.values;
  const checked = (n: keyof BillingInitial) => (v ? v[n] === "on" : Boolean(initial[n]));
  const err = (n: string) => state.fieldErrors?.[n];

  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="Automatic invoices">
        <Check name="billingAutoCreate" checked={checked("billingAutoCreate")}>
          <strong>Create monthly invoices automatically</strong> – each rental is billed in advance on its delivery-date anniversary.
        </Check>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            name="billingDaysBefore"
            label="Create them this many days before they're due"
            inputMode="decimal"
            defaultValue={v?.billingDaysBefore ?? String(initial.billingDaysBefore)}
            error={err("billingDaysBefore")}
          />
        </div>
        <Check name="billingAutoSend" checked={checked("billingAutoSend")}>
          <strong>Email new invoices to customers automatically</strong> (each morning). Leave off to review and send them yourself.
        </Check>
        <TextField
          name="firstInvoiceLabel"
          label="Wording of the first invoice's charge (delivery + first month, billed as one service)"
          defaultValue={v?.firstInvoiceLabel ?? initial.firstInvoiceLabel}
          error={err("firstInvoiceLabel")}
        />
      </FieldGroup>

      <FieldGroup title="Invoice numbers">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField name="invoicePrefix" label="Prefix" defaultValue={v?.invoicePrefix ?? initial.invoicePrefix} error={err("invoicePrefix")} hint="e.g. INV- gives INV-1001" />
          <TextField
            name="nextInvoiceNumber"
            label="Next number"
            inputMode="decimal"
            defaultValue={v?.nextInvoiceNumber ?? String(initial.nextInvoiceNumber)}
            error={err("nextInvoiceNumber")}
          />
        </div>
      </FieldGroup>

      <FieldGroup
        title="Sales tax"
        description="Check with your accountant. Each charge is taxed at the rate of the city where the box is (Settings → Sales tax). Services (delivery, first month, fees) and rentals (months 2 onward) can be taxed separately."
      >
        <Check name="taxIncluded" checked={checked("taxIncluded")}>
          <strong>Prices include sales tax</strong> – customers see your even price (e.g. $185) and the tax inside it is worked out backwards. Leave off to
          add tax on top.
        </Check>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            name="taxRate"
            label="Rate when the city isn't known (%)"
            inputMode="decimal"
            defaultValue={v?.taxRate ?? (initial.taxRateBps / 100).toString()}
            error={err("taxRate")}
            hint="Used only for charges with no tax area, e.g. an invoice without a job site."
          />
        </div>
        <Check name="taxRentals" checked={checked("taxRentals")}>
          Charge tax on <strong>rental</strong> lines (monthly storage after the first month)
        </Check>
        <Check name="taxServices" checked={checked("taxServices")}>
          Charge tax on <strong>service</strong> lines (delivery + first month, redelivery, pickup, cleaning)
        </Check>
      </FieldGroup>

      <FieldGroup title="How customers can pay online">
        <Check name="payByBank" checked={checked("payByBank")}>
          <strong>Bank account (ACH)</strong> – lowest fee (Stripe: 0.8%, max $5). Takes 3–5 business days to clear.
        </Check>
        <Check name="payByCard" checked={checked("payByCard")}>
          <strong>Card</strong> – Stripe: 2.9% + 30¢. Paid at once.
        </Check>
        {err("payByCard") && <p className="text-xs text-red-700 dark:text-red-300">{err("payByCard")}</p>}
      </FieldGroup>

      <FieldGroup title="Footer" description="Printed at the bottom of every invoice, e.g. payment terms or your address.">
        <TextArea name="invoiceFooter" label="Footer text" defaultValue={v?.invoiceFooter ?? initial.invoiceFooter ?? ""} rows={2} />
      </FieldGroup>

      <FormError error={state.error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.message && !state.error && <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>}
      </div>
    </form>
  );
}
