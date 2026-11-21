"use client";
import { useActionState } from "react";
import { FormError, SelectField, TextArea, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function YardForm({ action, initial, submitLabel }: {
  action: Action;
  initial: Record<string, string>;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string) => state.values?.[n] ?? initial[n] ?? "";
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-6">
      <TextField className="sm:col-span-4" name="name" label="Name" required placeholder="e.g. Hurricane Yard" defaultValue={v("name")} error={state.fieldErrors?.name} />
      <SelectField
        className="sm:col-span-2"
        name="type"
        label="Type"
        defaultValue={v("type") || "YARD"}
        options={[
          { value: "YARD", label: "Yard" },
          { value: "DEPOT", label: "Depot" },
          { value: "OFFICE", label: "Office" },
        ]}
      />
      <TextField className="sm:col-span-6" name="addressLine1" label="Street address" defaultValue={v("addressLine1")} />
      <TextField className="sm:col-span-6" name="addressLine2" label="Unit / suite" defaultValue={v("addressLine2")} />
      <TextField className="sm:col-span-3" name="city" label="City" defaultValue={v("city")} />
      <TextField className="sm:col-span-1" name="state" label="State" defaultValue={v("state") || "UT"} />
      <TextField className="sm:col-span-2" name="postalCode" label="ZIP" inputMode="numeric" defaultValue={v("postalCode")} />
      <TextArea className="sm:col-span-6" name="notes" label="Notes (gate code, hours, etc.)" rows={2} defaultValue={v("notes")} />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : submitLabel}
        </button>
        {state.message && !state.error && <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>}
        <FormError error={state.error} />
      </div>
    </form>
  );
}
