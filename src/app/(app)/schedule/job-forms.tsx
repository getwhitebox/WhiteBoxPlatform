"use client";
// Forms for trips: schedule, reschedule, complete, on my way, trip photos.
import { useActionState, useState } from "react";
import { PhotoPicker } from "@/components/photo-picker";
import { FormError, SelectField, TextField } from "@/components/form-fields";
import { SubmitButton } from "@/components/submit-button";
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

/** Required safety step: nobody is inside the box. Must be done before the trip can be finished. */
export function InsideCheckForm({ action, isDelivery, primary }: { action: Action; isDelivery: boolean; primary: boolean }) {
  const [state, formAction, pending] = useActionState(action, {});
  const [byCustomer, setByCustomer] = useState(false);
  return (
    <form action={formAction} className="space-y-3 rounded-lg border-2 border-amber-500 bg-amber-50 p-3 dark:bg-amber-950/40">
      <div>
        <p className="font-semibold">⚠ Inside check (required)</p>
        <p className="text-sm">
          {isDelivery
            ? "Before you leave the box: look all the way inside. Make sure there is no child, adult or animal in it."
            : "Before you move the box: look all the way inside. Make sure there is no child, adult or animal in it."}
        </p>
      </div>
      <input type="hidden" name="method" value={byCustomer ? "CUSTOMER_CONFIRMED" : "LOOKED_INSIDE"} />
      {byCustomer && (
        <TextField
          name="confirmedBy"
          label="Who looked inside and told you it's clear?"
          required
          defaultValue={state.values?.confirmedBy ?? ""}
          error={state.fieldErrors?.confirmedBy}
        />
      )}
      <button type="submit" disabled={pending} className={`${primary ? btn.primary : btn.secondary} w-full sm:w-auto`}>
        {pending ? "Saving…" : byCustomer ? "✓ They looked inside, no one is in it" : "✓ I looked inside, no one is in it"}
      </button>
      {!isDelivery && (
        <button type="button" onClick={() => setByCustomer(!byCustomer)} className={`${btn.link} block`}>
          {byCustomer ? "I can look inside myself" : "It's locked and I can't look inside"}
        </button>
      )}
      <FormError error={state.error} />
    </form>
  );
}

export function CompleteJobForm({ action, withCleanliness, label, companyId, jobId, photoHint }: {
  action: Action;
  withCleanliness: boolean;
  label: string;
  companyId: string;
  jobId: string;
  /** What to photograph, e.g. "Photos of the placed box (optional)". */
  photoHint: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [uploading, setUploading] = useState(false);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <div className="basis-full">
        <p className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">{photoHint}</p>
        <PhotoPicker
          companyId={companyId}
          folder={`jobs/${jobId}`}
          onBusyChange={setUploading}
          hint="Opens the camera or your photos. You can email or text them to the customer after saving."
        />
      </div>
      {withCleanliness && (
        <SelectField
          name="cleanliness"
          label="Condition check"
          emptyLabel="— Skip —"
          options={Object.entries(CLEANLINESS_LABELS).map(([value, l]) => ({ value, label: l }))}
        />
      )}
      <TextField name="note" label="Note (optional)" className="min-w-0 flex-1 basis-40" />
      <button type="submit" disabled={pending || uploading} className={`${btn.primary} w-full sm:w-auto`}>
        {pending ? "Saving…" : uploading ? "Uploading photos…" : label}
      </button>
      <div className="basis-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

/** Photos of a finished trip, with buttons to email or text them to the customer. */
export function TripPhotos({ photos, addAction, emailAction, textAction, companyId, jobId, email, phone, ready }: {
  photos: { id: string; url: string | null }[];
  addAction: Action;
  emailAction: Action;
  textAction: Action;
  companyId: string;
  jobId: string;
  email: string | null;
  phone: string | null;
  ready: { email: boolean; text: boolean };
}) {
  const [addState, addFormAction, adding] = useActionState(addAction, {});
  const [emailState, emailFormAction, emailing] = useActionState(emailAction, {});
  const [textState, textFormAction, texting] = useActionState(textAction, {});
  const [uploading, setUploading] = useState(false);
  const [pickerKey, setPickerKey] = useState(0);
  const [lastAdd, setLastAdd] = useState(addState);
  // After photos are saved, start a fresh picker.
  if (lastAdd !== addState) {
    setLastAdd(addState);
    if (addState.message) setPickerKey((k) => k + 1);
  }
  const n = photos.length;

  return (
    <div className="mt-3 space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Photos{n ? ` (${n})` : ""}</p>
      {n > 0 && (
        <ul className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <li key={p.id}>
              {p.url ? (
                <a href={p.url} target="_blank" rel="noreferrer" title="Open full size">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="Trip photo" className="h-20 w-20 rounded-lg object-cover ring-1 ring-zinc-300 dark:ring-zinc-700" />
                </a>
              ) : (
                <span className="flex h-20 w-20 items-center justify-center rounded-lg bg-zinc-100 text-xs text-zinc-600 dark:text-zinc-400 dark:bg-zinc-800">Unavailable</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {n > 0 && (
        <div className="flex flex-wrap items-start gap-2">
          <form action={emailFormAction} className="inline-flex flex-col gap-1">
            <SubmitButton label="Email photos" busyLabel="Sending…" pending={emailing} disabled={!email || !ready.email} confirm={`Email ${n} photo${n === 1 ? "" : "s"} to ${email}?`} />
            <span className="text-xs text-zinc-600 dark:text-zinc-400">
              {!email ? "No email on file for this customer" : !ready.email ? "Email sending isn't set up" : `To ${email}`}
            </span>
          </form>
          <form action={textFormAction} className="inline-flex flex-col gap-1">
            <SubmitButton label="Text photos" busyLabel="Sending…" pending={texting} disabled={!phone || !ready.text} confirm={`Text ${n === 1 ? "this photo" : "these photos"} to ${phone}?`} />
            <span className="text-xs text-zinc-600 dark:text-zinc-400">
              {!phone ? "No phone on file for this customer" : !ready.text ? "Texting isn't set up yet" : `To ${phone}`}
            </span>
          </form>
        </div>
      )}
      {[emailState, textState].map((s, i) =>
        s.error ? (
          <p key={i} role="alert" className="text-sm text-red-700 dark:text-red-300">{s.error}</p>
        ) : s.message ? (
          <p key={i} role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{s.message}</p>
        ) : null,
      )}

      {n < 10 && (
        <details>
          <summary className="cursor-pointer text-sm underline">{n ? "Add more photos" : "Add photos"}</summary>
          <form action={addFormAction} className="mt-2 space-y-2">
            <PhotoPicker key={pickerKey} companyId={companyId} folder={`jobs/${jobId}`} onBusyChange={setUploading} />
            <button type="submit" disabled={adding || uploading} className={btn.primary}>
              {adding ? "Saving…" : uploading ? "Uploading photos…" : "Save photos"}
            </button>
            <FormError error={addState.error} />
            <Saved state={addState} />
          </form>
        </details>
      )}
    </div>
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
    <form action={formAction} className="inline-flex flex-col gap-1">
      <SubmitButton label={label} pending={pending} className={className} confirm={confirm} />
      {state.error && <span className="text-xs text-red-700 dark:text-red-300">{state.error}</span>}
    </form>
  );
}
