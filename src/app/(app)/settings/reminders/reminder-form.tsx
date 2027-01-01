"use client";
import { useActionState } from "react";
import { FieldGroup, FormError, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";
import { formatPhone } from "@/lib/format";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function ReminderSettingsForm({ action, initial }: {
  action: Action;
  initial: { remindDayBefore: boolean; remindOnMyWay: boolean; reminderReplyTo: string | null; reminderPhone: string | null; textNumber: string | null; remindByText: boolean };
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="Which reminders to send">
        <label className="flex items-start gap-2 text-sm text-zinc-800 dark:text-zinc-200">
          <input type="checkbox" name="remindDayBefore" defaultChecked={initial.remindDayBefore} className="mt-1" />
          <span>
            <strong>Day before</strong> – sent automatically each afternoon (around 4–5 PM) for the next day&apos;s trips, with the date,
            arrival window and address.
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-zinc-800 dark:text-zinc-200">
          <input type="checkbox" name="remindOnMyWay" defaultChecked={initial.remindOnMyWay} className="mt-1" />
          <span>
            <strong>On our way</strong> – sent when the driver taps “On my way” (“arriving in about 30 minutes”).
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-zinc-800 dark:text-zinc-200">
          <input type="checkbox" name="remindByText" defaultChecked={initial.remindByText} className="mt-1" />
          <span>
            <strong>Also send these as texts</strong> – to customers who agreed to get texts.
          </span>
        </label>
      </FieldGroup>

      <FieldGroup title="Contact details shown in reminders" description="Customers who reply to a reminder email reach this address.">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            name="reminderReplyTo"
            label="Replies go to (email)"
            type="email"
            placeholder="e.g. getwhitebox@gmail.com"
            defaultValue={state.values?.reminderReplyTo ?? initial.reminderReplyTo ?? ""}
            error={state.fieldErrors?.reminderReplyTo}
          />
          <TextField
            name="reminderPhone"
            label="Phone number to call"
            type="tel"
            defaultValue={state.values?.reminderPhone ?? initial.reminderPhone ?? ""}
          />
          <TextField
            name="textNumber"
            label="Number texts are sent from"
            type="tel"
            hint="Your Twilio-enabled business number. Leave empty to turn texting off."
            defaultValue={state.values?.textNumber ?? formatPhone(initial.textNumber)}
            error={state.fieldErrors?.textNumber}
          />
        </div>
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
