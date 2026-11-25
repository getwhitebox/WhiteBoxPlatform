"use client";
import { useActionState } from "react";
import { FormError, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function Saved({ state }: { state: ActionState }) {
  return state.message && !state.error ? <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span> : null;
}

export function TaxRateForm({ action, today }: { action: Action; today: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string, d = "") => state.values?.[n] ?? d;
  return (
    <form action={formAction} className="grid gap-2 sm:grid-cols-6">
      <TextField className="sm:col-span-1" name="rate" label="New rate (%)" inputMode="numeric" placeholder="6.75" defaultValue={v("rate")} error={state.fieldErrors?.rate} />
      <TextField className="sm:col-span-2" name="effectiveFrom" label="Starts on" type="date" defaultValue={v("effectiveFrom", today)} error={state.fieldErrors?.effectiveFrom} />
      <TextField className="sm:col-span-3" name="source" label="Source (optional)" placeholder="Utah rate table, Q1 2027" defaultValue={v("source")} />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : "Save rate"}
        </button>
        <Saved state={state} />
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function TaxAreaForm({ action, initial, submitLabel }: { action: Action; initial: Record<string, string>; submitLabel: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string) => state.values?.[n] ?? initial[n] ?? "";
  return (
    <form action={formAction} className="grid gap-2 sm:grid-cols-6">
      <TextField className="sm:col-span-3" name="name" label="Name" required placeholder="e.g. St. George" defaultValue={v("name")} error={state.fieldErrors?.name} />
      <TextField className="sm:col-span-3" name="code" label="State location code" required placeholder="e.g. 27-020" defaultValue={v("code")} error={state.fieldErrors?.code} />
      <TextField
        className="sm:col-span-6"
        name="cities"
        label="City names in addresses (comma-separated)"
        placeholder="St George, St. George, Saint George"
        defaultValue={v("cities")}
        hint="Job sites in these cities are put in this area automatically. Leave empty for areas you choose by hand (e.g. unincorporated county)."
      />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : submitLabel}
        </button>
        <Saved state={state} />
        <FormError error={state.error} />
      </div>
    </form>
  );
}
