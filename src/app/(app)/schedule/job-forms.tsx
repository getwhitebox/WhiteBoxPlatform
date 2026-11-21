"use client";
// Forms for trips: schedule, reschedule, complete, on my way.
import { useActionState } from "react";
import { FormError, SelectField, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import { CLEANLINESS_LABELS, JOB_TYPE_LABELS } from "@/lib/labels";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function Saved({ state }: { state: ActionState }) {
  return state.message && !state.error ? (
    <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
      {state.message}
    </span>
  ) : null;
}

export function ScheduleJobForm({ action, types, today, yards, hasNewAddress, windowMinutes, jobMinutes }: {
  action: Action;
  types: (keyof typeof JOB_TYPE_LABELS)[];
  today: string;
  yards: { id: string; name: string }[];
  hasNewAddress: boolean;
  windowMinutes: number;
  jobMinutes: Record<string, number>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string, d = "") => state.values?.[n] ?? d;
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-4">
      <SelectField
        className="sm:col-span-2"
        name="type"
        label="Trip"
        defaultValue={v("type", types[0])}
        options={types.map((t) => ({ value: t, label: JOB_TYPE_LABELS[t] }))}
      />
      <TextField name="date" label="Date" type="date" required defaultValue={v("date", today)} error={state.fieldErrors?.date} />
      <TextField
        name="plannedTime"
        label="Planned time"
        type="time"
        defaultValue={v("plannedTime")}
        error={state.fieldErrors?.plannedTime}
        hint={windowMinutes ? `Customer is told ±${windowMinutes} min` : undefined}
      />
      {types.includes("FROM_STORAGE") && (
        <SelectField
          className="sm:col-span-2"
          name="deliverTo"
          label="From storage, deliver to"
          defaultValue={v("deliverTo", hasNewAddress ? "NEW_ADDRESS" : "SITE")}
          options={[
            { value: "NEW_ADDRESS", label: "Customer's new address" },
            { value: "SITE", label: "Back to the original address" },
          ]}
        />
      )}
      {(types.includes("TO_STORAGE") || types.includes("PICKUP")) && yards.length > 1 && (
        <SelectField className="sm:col-span-2" name="yardId" label="Yard" options={yards.map((y) => ({ value: y.id, label: y.name }))} />
      )}
      <TextField
        name="durationMinutes"
        label="Minutes"
        inputMode="numeric"
        defaultValue={v("durationMinutes", String(jobMinutes[types[0]] ?? 60))}
      />
      <TextField className="sm:col-span-3" name="notes" label="Notes for the driver (optional)" defaultValue={v("notes")} />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-4">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : "Schedule trip"}
        </button>
        <Saved state={state} />
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function RescheduleForm({ action, initial }: { action: Action; initial: Record<string, string> }) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string) => state.values?.[n] ?? initial[n] ?? "";
  return (
    <details open={Boolean(state.error)}>
      <summary className={`${btn.link} cursor-pointer`}>Change date / time</summary>
      <form action={formAction} className="mt-2 grid gap-2 sm:grid-cols-4">
        <TextField name="date" label="Date" type="date" required defaultValue={v("date")} error={state.fieldErrors?.date} />
        <TextField name="plannedTime" label="Planned time" type="time" defaultValue={v("plannedTime")} error={state.fieldErrors?.plannedTime} />
        <TextField name="durationMinutes" label="Minutes" inputMode="numeric" defaultValue={v("durationMinutes")} error={state.fieldErrors?.durationMinutes} />
        <TextField name="notes" label="Driver notes" defaultValue={v("notes")} />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-4">
          <button type="submit" disabled={pending} className={btn.secondary}>
            {pending ? "Saving…" : "Save"}
          </button>
          <Saved state={state} />
          <FormError error={state.error} />
        </div>
      </form>
    </details>
  );
}

export function CompleteJobForm({ action, withCleanliness, label }: { action: Action; withCleanliness: boolean; label: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      {withCleanliness && (
        <SelectField
          name="cleanliness"
          label="Condition check"
          emptyLabel="— Skip —"
          options={Object.entries(CLEANLINESS_LABELS).map(([value, l]) => ({ value, label: l }))}
        />
      )}
      <TextField name="note" label="Note (optional)" className="min-w-0 flex-1 basis-40" />
      <button type="submit" disabled={pending} className={btn.primary}>
        {pending ? "Saving…" : label}
      </button>
      <div className="basis-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function SimpleActionButton({ action, label, className = btn.secondary, confirm }: {
  action: Action;
  label: string;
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
      className="inline-flex flex-col gap-1"
    >
      <button type="submit" disabled={pending} className={className}>
        {pending ? "…" : label}
      </button>
      {state.error && <span className="text-xs text-red-700 dark:text-red-300">{state.error}</span>}
    </form>
  );
}
