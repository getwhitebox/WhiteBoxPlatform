"use client";
import { useActionState } from "react";
import { FieldGroup, FormError, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import { WEEKDAY_LABELS } from "@/lib/labels";
import type { ActionState } from "@/server/forms";
import type { ScheduleSettings } from "@/server/jobs";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function ScheduleSettingsForm({ action, settings }: { action: Action; settings: ScheduleSettings }) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = (n: string) => state.fieldErrors?.[n];
  const m = (t: string) => String(settings.jobMinutes[t] ?? 60);
  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="Arrival window" description="Customers are told the planned time plus or minus this many minutes.">
        <TextField
          name="windowMinutes"
          label="Window (± minutes)"
          inputMode="numeric"
          defaultValue={state.values?.windowMinutes ?? String(settings.windowMinutes)}
          error={err("windowMinutes")}
          hint="30 means a 10:00 stop is shown as 9:30 – 10:30. Use 0 for an exact time."
          className="max-w-xs"
        />
      </FieldGroup>

      <FieldGroup title="Working days and hours">
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">Days</legend>
          <div className="flex flex-wrap gap-3">
            {WEEKDAY_LABELS.map((d, i) => (
              <label key={d} className="flex items-center gap-1.5 text-sm text-zinc-800 dark:text-zinc-200">
                <input type="checkbox" name="workDays" value={i} defaultChecked={settings.workDays.includes(i)} />
                {d}
              </label>
            ))}
          </div>
          {err("workDays") && <p className="text-xs text-red-700">{err("workDays")![0]}</p>}
        </fieldset>
        <div className="grid max-w-md gap-3 sm:grid-cols-2">
          <TextField name="dayStart" label="Day starts" type="time" defaultValue={state.values?.dayStart ?? settings.dayStart} error={err("dayStart")} />
          <TextField name="dayEnd" label="Day ends" type="time" defaultValue={state.values?.dayEnd ?? settings.dayEnd} error={err("dayEnd")} />
        </div>
      </FieldGroup>

      <FieldGroup title="Typical trip length (minutes)" description="Used to plan the day and warn about overlapping trips. Can be changed on any trip.">
        <div className="grid gap-3 sm:grid-cols-4">
          <TextField name="DELIVERY" label="Delivery" inputMode="numeric" defaultValue={state.values?.DELIVERY ?? m("DELIVERY")} error={err("DELIVERY")} />
          <TextField name="TO_STORAGE" label="To storage" inputMode="numeric" defaultValue={state.values?.TO_STORAGE ?? m("TO_STORAGE")} error={err("TO_STORAGE")} />
          <TextField name="FROM_STORAGE" label="From storage" inputMode="numeric" defaultValue={state.values?.FROM_STORAGE ?? m("FROM_STORAGE")} error={err("FROM_STORAGE")} />
          <TextField name="PICKUP" label="Pickup" inputMode="numeric" defaultValue={state.values?.PICKUP ?? m("PICKUP")} error={err("PICKUP")} />
        </div>
      </FieldGroup>

      <FormError error={state.error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : "Save settings"}
        </button>
        {state.message && !state.error && <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>}
      </div>
    </form>
  );
}
