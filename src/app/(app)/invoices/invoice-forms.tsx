"use client";
import { useActionState, useState } from "react";
import { FormError, SelectField, TextField, fieldClass } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
type SimpleAction = () => Promise<ActionState>;

const KIND_OPTIONS = [
  { value: "OTHER", label: "Other" },
  { value: "CLEANING", label: "Cleaning" },
  { value: "DAMAGE", label: "Damage" },
  { value: "DELIVERY", label: "Delivery" },
  { value: "REDELIVERY", label: "Redelivery" },
  { value: "PICKUP", label: "Pickup" },
  { value: "RENT", label: "Rent" },
];
const TAX_OPTIONS = [
  { value: "SERVICE", label: "Service" },
  { value: "RENTAL", label: "Rental" },
];

function Saved({ state }: { state: ActionState }) {
  if (!state.message || state.error) return null;
  return <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>;
}

/** A single button that runs an action and shows the result next to it. */
export function ActionButton({ action, label, busyLabel = "Working…", className = btn.secondary, confirm }: {
  action: SimpleAction;
  label: string;
  busyLabel?: string;
  className?: string;
  confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className="inline-flex flex-wrap items-center gap-2"
    >
      <button type="submit" disabled={pending} className={className}>
        {pending ? busyLabel : label}
      </button>
      <Saved state={state} />
      {state.error && <span className="text-xs text-red-700 dark:text-red-300">{state.error}</span>}
    </form>
  );
}

function ChargeRow({ i, state, required }: { i: number; state: ActionState; required?: boolean }) {
  const v = (n: string) => state.values?.[`${n}_${i}`] ?? "";
  const err = (n: string) => state.fieldErrors?.[`${n}_${i}`];
  return (
    <div className="grid gap-2 sm:grid-cols-12">
      <TextField className="sm:col-span-6" name={`description_${i}`} label={i === 0 ? "Charge" : `Charge ${i + 1}`} required={required} placeholder="e.g. Cleaning – heavy staining" defaultValue={v("description")} error={err("description")} />
      <TextField className="sm:col-span-2" name={`amount_${i}`} label="Amount ($)" inputMode="numeric" defaultValue={v("amount")} error={err("amount")} />
      <SelectField className="sm:col-span-2" name={`kind_${i}`} label="Type" options={KIND_OPTIONS} defaultValue={v("kind") || "OTHER"} />
      <SelectField className="sm:col-span-2" name={`taxCategory_${i}`} label="Tax as" options={TAX_OPTIONS} defaultValue={v("taxCategory") || "SERVICE"} />
    </div>
  );
}

export function NewInvoiceForm({ action, sites, today, defaultSiteId }: {
  action: Action;
  sites: { id: string; name: string }[];
  today: string;
  defaultSiteId?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [rows, setRows] = useState(2);
  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          name="projectId"
          label="Job site"
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
          emptyLabel="(No job site)"
          defaultValue={state.values?.projectId ?? defaultSiteId ?? ""}
          error={state.fieldErrors?.projectId}
        />
        <TextField name="dueDate" label="Due date" type="date" defaultValue={state.values?.dueDate ?? today} error={state.fieldErrors?.dueDate} />
      </div>
      <div className="space-y-3">
        {Array.from({ length: rows }, (_, i) => (
          <ChargeRow key={i} i={i} state={state} required={i === 0} />
        ))}
        {rows < 8 && (
          <button type="button" className={btn.link} onClick={() => setRows(rows + 1)}>
            + Another charge
          </button>
        )}
      </div>
      <TextField name="notes" label="Note to the customer (optional)" defaultValue={state.values?.notes ?? ""} />
      <FormError error={state.error} />
      <button type="submit" disabled={pending} className={btn.primary}>
        {pending ? "Creating…" : "Create invoice"}
      </button>
    </form>
  );
}

export function AddLineForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="grid gap-2 sm:grid-cols-12" key={state.message ?? "form"}>
      <TextField className="sm:col-span-5" name="description" label="Add a charge" placeholder="e.g. Damage – dented door" defaultValue={state.values?.description} error={state.fieldErrors?.description} />
      <TextField className="sm:col-span-2" name="amount" label="Amount ($)" inputMode="numeric" defaultValue={state.values?.amount} error={state.fieldErrors?.amount} />
      <SelectField className="sm:col-span-2" name="kind" label="Type" options={KIND_OPTIONS} defaultValue={state.values?.kind ?? "OTHER"} />
      <SelectField className="sm:col-span-2" name="taxCategory" label="Tax as" options={TAX_OPTIONS} defaultValue={state.values?.taxCategory ?? "SERVICE"} />
      <div className="flex items-end sm:col-span-1">
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "…" : "Add"}
        </button>
      </div>
      <div className="sm:col-span-12">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function PaymentForm({ action, balance, today }: { action: Action; balance: string; today: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="grid gap-2 sm:grid-cols-12">
      <TextField className="sm:col-span-2" name="amount" label="Amount ($)" inputMode="numeric" defaultValue={state.values?.amount ?? balance} error={state.fieldErrors?.amount} />
      <SelectField
        className="sm:col-span-3"
        name="method"
        label="Paid by"
        defaultValue={state.values?.method ?? "CHECK"}
        options={[
          { value: "CHECK", label: "Check" },
          { value: "CASH", label: "Cash" },
          { value: "SQUARE", label: "Square" },
          { value: "CARD", label: "Card (other)" },
          { value: "BANK", label: "Bank transfer" },
          { value: "OTHER", label: "Other" },
        ]}
      />
      <TextField className="sm:col-span-3" name="receivedOn" label="Received on" type="date" defaultValue={state.values?.receivedOn ?? today} error={state.fieldErrors?.receivedOn} />
      <TextField className="sm:col-span-4" name="note" label="Note (e.g. check #)" defaultValue={state.values?.note} />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-12">
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : "Record payment"}
        </button>
        <Saved state={state} />
      </div>
      <div className="sm:col-span-12">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function SendForm({ action, defaultTo, sentBefore }: { action: Action; defaultTo: string; sentBefore: boolean }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <div className="min-w-64 flex-1">
        <TextField name="to" label="Email to" type="email" defaultValue={state.values?.to ?? defaultTo} error={state.fieldErrors?.to} />
      </div>
      <button type="submit" disabled={pending} className={btn.primary}>
        {pending ? "Sending…" : sentBefore ? "Send again" : "Email invoice"}
      </button>
      <Saved state={state} />
      <div className="basis-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function VoidForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm("Void this invoice? The customer will no longer be able to pay it.")) e.preventDefault();
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <div className="min-w-64 flex-1">
        <TextField name="reason" label="Reason (optional)" />
      </div>
      <button type="submit" disabled={pending} className={btn.danger}>
        {pending ? "Voiding…" : "Void invoice"}
      </button>
      <div className="basis-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <input readOnly value={url} aria-label="Pay link" className={`${fieldClass} max-w-md text-xs`} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        className={btn.secondary}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            /* the box is selectable as a fallback */
          }
        }}
      >
        {copied ? "Copied" : "Copy link"}
      </button>
    </span>
  );
}

export function RentalBillingForm({ action, initial }: {
  action: Action;
  initial: { autoBill: boolean; nextBillDate: string; redeliveryFee: string };
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <label className="flex items-start gap-2 text-sm text-zinc-800 dark:text-zinc-200">
        <input type="checkbox" name="autoBill" defaultChecked={state.values ? state.values.autoBill === "on" : initial.autoBill} className="mt-1" />
        <span>
          <strong>Bill this rental from this app</strong> – first invoice, monthly invoices on the delivery-date anniversary, redelivery and pickup
          fees. Leave off while it&apos;s still billed in Square.
        </span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          name="nextBillDate"
          label="Next monthly charge starts"
          type="date"
          defaultValue={state.values?.nextBillDate ?? initial.nextBillDate}
          error={state.fieldErrors?.nextBillDate}
          hint="Set automatically at delivery. For a rental moving over from Square, enter the next date it's due."
        />
        <TextField
          name="redeliveryFee"
          label="Redelivery fee ($) – yard to new address"
          inputMode="numeric"
          defaultValue={state.values?.redeliveryFee ?? initial.redeliveryFee}
          error={state.fieldErrors?.redeliveryFee}
        />
      </div>
      <FormError error={state.error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : "Save billing"}
        </button>
        <Saved state={state} />
      </div>
    </form>
  );
}
