"use client";
import { useActionState } from "react";
import { FormError, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function ContainerTypeForm({ action, initial, submitLabel }: {
  action: Action;
  initial: Record<string, string>;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string) => state.values?.[n] ?? initial[n] ?? "";
  const err = (n: string) => state.fieldErrors?.[n];
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-6">
      <TextField className="sm:col-span-3" name="name" label="Name" required defaultValue={v("name")} error={err("name")} />
      <TextField name="lengthFt" label="Length (ft)" inputMode="numeric" defaultValue={v("lengthFt")} error={err("lengthFt")} />
      <TextField name="widthFt" label="Width (ft)" inputMode="numeric" defaultValue={v("widthFt")} error={err("widthFt")} />
      <TextField name="heightFt" label="Height (ft)" inputMode="numeric" defaultValue={v("heightFt")} error={err("heightFt")} />
      <TextField className="sm:col-span-3" name="monthlyRate" label="Monthly rate ($)" inputMode="numeric" defaultValue={v("monthlyRate")} error={err("monthlyRate")} />
      <TextField className="sm:col-span-3" name="deliveryFee" label="Delivery fee ($)" inputMode="numeric" defaultValue={v("deliveryFee")} error={err("deliveryFee")} />
      <TextField className="sm:col-span-3" name="pickupFee" label="Pickup fee ($)" inputMode="numeric" defaultValue={v("pickupFee")} error={err("pickupFee")} />
      <TextField
        className="sm:col-span-3"
        name="redeliveryFee"
        label="Redelivery fee ($) – yard to new address"
        inputMode="numeric"
        defaultValue={v("redeliveryFee")}
        error={err("redeliveryFee")}
      />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : submitLabel}
        </button>
        {state.message && !state.error && <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>}
      </div>
      <div className="sm:col-span-6">
        <FormError error={state.error} />
      </div>
    </form>
  );
}
