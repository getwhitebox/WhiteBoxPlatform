"use client";
// Forms used on the container pages.
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { PhotoPicker } from "@/components/photo-picker";
import { FieldGroup, FormError, SelectField, TextArea, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import {
  CLEANLINESS_LABELS,
  CONTAINER_CONDITION_LABELS,
  CONTAINER_STATUS_LABELS,
  ISSUE_SEVERITY_LABELS,
  ISSUE_TYPE_LABELS,
} from "@/lib/labels";
import type { ActionState } from "@/server/forms";
import { BoxDiagram } from "./box-diagram";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
const opts = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

function useForm(action: Action) {
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.message && !state.error) ref.current?.reset();
  }, [state]);
  return { state, formAction, pending, ref };
}

function Status({ state }: { state: ActionState }) {
  return (
    <>
      {state.message && !state.error && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          {state.message}
        </p>
      )}
      <FormError error={state.error} />
    </>
  );
}

/** Manually change status (Available / Maintenance / Retired) with a reason. */
export function StatusForm({ action, current }: { action: Action; current: string }) {
  const { state, formAction, pending, ref } = useForm(action);
  const choices = ["AVAILABLE", "MAINTENANCE", "RETIRED"].filter((s) => s !== current);
  return (
    <form ref={ref} action={formAction} className="grid gap-3 sm:grid-cols-2">
      <SelectField
        name="toStatus"
        label="Change status to"
        options={choices.map((s) => ({ value: s, label: CONTAINER_STATUS_LABELS[s as keyof typeof CONTAINER_STATUS_LABELS] }))}
      />
      <TextField name="note" label="Reason" required placeholder="e.g. Back from repair shop" error={state.fieldErrors?.note} />
      <div className="space-y-2 sm:col-span-2">
        <Status state={state} />
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : "Change status"}
        </button>
      </div>
    </form>
  );
}

/** Quick condition check: clean / needs sweep / needs wash. */
export function InspectionForm({ action }: { action: Action }) {
  const { state, formAction, pending, ref } = useForm(action);
  return (
    <form ref={ref} action={formAction} className="grid gap-3 sm:grid-cols-2">
      <SelectField name="cleanliness" label="Cleanliness" options={opts(CLEANLINESS_LABELS)} />
      <TextField name="note" label="Note (optional)" placeholder="e.g. Checked after pickup from 12 Oak St" />
      <div className="space-y-2 sm:col-span-2">
        <Status state={state} />
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : "Record inspection"}
        </button>
      </div>
    </form>
  );
}

export function NoteForm({ action }: { action: Action }) {
  const { state, formAction, pending, ref } = useForm(action);
  return (
    <form ref={ref} action={formAction} className="space-y-2">
      <TextArea name="note" label="Add a note to the history" rows={2} error={state.fieldErrors?.note} />
      <Status state={state} />
      <button type="submit" disabled={pending} className={btn.secondary}>
        {pending ? "Saving…" : "Add note"}
      </button>
    </form>
  );
}

export function StartMaintenanceForm({ action }: { action: Action }) {
  const { state, formAction, pending, ref } = useForm(action);
  return (
    <details className="mt-3" open={Boolean(state.error)}>
      <summary className={`${btn.secondary} cursor-pointer list-none`}>Start maintenance</summary>
      <form ref={ref} action={formAction} className="mt-3 grid gap-3 sm:grid-cols-2">
        <TextField name="description" label="What's being done" required placeholder="e.g. Replace door seal" error={state.fieldErrors?.description} />
        <TextField name="vendor" label="Who's doing it (optional)" placeholder="e.g. In house, ABC Welding" />
        <div className="space-y-2 sm:col-span-2">
          <p className="text-xs text-zinc-600 dark:text-zinc-400">The box will show as “Maintenance” until this is completed.</p>
          <Status state={state} />
          <button type="submit" disabled={pending} className={btn.primary}>
            {pending ? "Saving…" : "Start maintenance"}
          </button>
        </div>
      </form>
    </details>
  );
}

export function CompleteMaintenanceForm({ action }: { action: Action }) {
  const { state, formAction, pending, ref } = useForm(action);
  return (
    <form ref={ref} action={formAction} className="mt-2 flex flex-wrap items-end gap-2">
      <TextField name="cost" label="Cost ($, optional)" inputMode="decimal" error={state.fieldErrors?.cost} className="w-32" />
      <TextField name="note" label="Note (optional)" className="min-w-0 flex-1 basis-48" />
      <button type="submit" disabled={pending} className={btn.primary}>
        {pending ? "Saving…" : "Mark complete"}
      </button>
      <div className="basis-full">
        <Status state={state} />
      </div>
    </form>
  );
}

export function ResolveIssueForm({ action }: { action: Action }) {
  const { state, formAction, pending, ref } = useForm(action);
  return (
    <details className="mt-2" open={Boolean(state.error)}>
      <summary className={`${btn.link} cursor-pointer`}>Close this issue</summary>
      <form ref={ref} action={formAction} className="mt-2 flex flex-wrap items-end gap-2">
        <SelectField
          name="outcome"
          label="Outcome"
          options={[
            { value: "RESOLVED", label: "Cleaned / repaired" },
            { value: "ACCEPTED", label: "Accepted as normal wear" },
          ]}
        />
        <TextField name="note" label="Note (optional)" className="min-w-0 flex-1 basis-48" />
        <button type="submit" disabled={pending} className={btn.secondary}>
          {pending ? "Saving…" : "Close issue"}
        </button>
        <div className="basis-full">
          <Status state={state} />
        </div>
      </form>
    </details>
  );
}

/** Full condition report form with the box diagram. */
export function IssueForm({ action, cancelHref, companyId, containerId }: {
  action: Action;
  cancelHref: string;
  companyId: string;
  containerId: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [uploading, setUploading] = useState(false);
  const v = (n: string) => state.values?.[n] ?? "";
  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="What's the issue?">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField name="type" label="Type" defaultValue={v("type") || "STAIN"} options={opts(ISSUE_TYPE_LABELS)} />
          <SelectField
            name="severity"
            label="How serious?"
            defaultValue={v("severity") || "COSMETIC"}
            options={opts(ISSUE_SEVERITY_LABELS)}
            hint="“Out of service” takes an available box off the rentable list."
          />
        </div>
      </FieldGroup>
      <FieldGroup title="Where is it?">
        <BoxDiagram initial={{ surface: v("surface"), zone: v("zone"), side: v("side") }} />
      </FieldGroup>
      <FieldGroup title="Details">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField name="approxSize" label="Approximate size" placeholder="e.g. about 12 × 18 inches" defaultValue={v("approxSize")} />
          <div className="hidden sm:block" />
          <TextArea
            className="sm:col-span-2"
            name="description"
            label="Description"
            placeholder="e.g. Dark oil stain, didn't come out with pressure washing"
            defaultValue={v("description")}
          />
        </div>
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          The date, your name and the job site the box is at are recorded automatically.
        </p>
      </FieldGroup>
      <FieldGroup title="Photos">
        <PhotoPicker companyId={companyId} containerId={containerId} onBusyChange={setUploading} />
      </FieldGroup>
      <FormError error={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending || uploading} className={btn.primary}>
          {pending ? "Saving…" : uploading ? "Waiting for photos…" : "Save report"}
        </button>
        <Link href={cancelHref} className={btn.secondary}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** Add container / edit details form. */
export function DetailsForm({ action, types, yards, initial, isNew, cancelHref }: {
  action: Action;
  types: { id: string; name: string }[];
  yards: { id: string; name: string }[];
  initial: Partial<Record<string, string | null>>;
  isNew: boolean;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string) => state.values?.[n] ?? initial[n] ?? "";
  const err = (n: string) => state.fieldErrors?.[n];
  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="Container">
        <div className="grid gap-3 sm:grid-cols-2">
          {isNew && (
            <TextField name="unitNumber" label="Unit number" required defaultValue={v("unitNumber")} error={err("unitNumber")} />
          )}
          <SelectField
            name="containerTypeId"
            label="Type"
            defaultValue={v("containerTypeId")}
            error={err("containerTypeId")}
            options={types.map((t) => ({ value: t.id, label: t.name }))}
          />
          <SelectField
            name="homeLocationId"
            label="Home yard"
            defaultValue={v("homeLocationId")}
            emptyLabel="— None —"
            options={yards.map((y) => ({ value: y.id, label: y.name }))}
          />
          <SelectField name="condition" label="Overall condition" defaultValue={v("condition") || "GOOD"} options={opts(CONTAINER_CONDITION_LABELS)} />
          <TextField name="serialNumber" label="Serial / manufacturer number" defaultValue={v("serialNumber")} />
          <TextField name="acquiredOn" label="Date acquired" type="date" defaultValue={v("acquiredOn")} error={err("acquiredOn")} />
          <TextField name="acquisitionCost" label="Purchase cost ($)" inputMode="decimal" defaultValue={v("acquisitionCost")} error={err("acquisitionCost")} />
          <TextArea className="sm:col-span-2" name="notes" label="Notes" defaultValue={v("notes")} />
        </div>
      </FieldGroup>
      <FormError error={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : isNew ? "Add container" : "Save changes"}
        </button>
        <Link href={cancelHref} className={btn.secondary}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** Add photos to an existing issue. */
export function AddPhotosForm({ action, companyId, containerId }: {
  action: Action;
  companyId: string;
  containerId: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [uploading, setUploading] = useState(false);
  const [key, setKey] = useState(0);
  // Clear the picker after a successful save (React's "adjust state while
  // rendering" pattern: runs once per new result).
  const [handled, setHandled] = useState(state);
  if (state !== handled) {
    setHandled(state);
    if (state.message) setKey((k) => k + 1);
  }
  return (
    <details className="mt-2">
      <summary className={`${btn.link} cursor-pointer`}>Add photos</summary>
      <form action={formAction} className="mt-2 space-y-2">
        <PhotoPicker key={key} companyId={companyId} containerId={containerId} onBusyChange={setUploading} />
        <Status state={state} />
        <button type="submit" disabled={pending || uploading} className={btn.secondary}>
          {pending ? "Saving…" : uploading ? "Waiting for photos…" : "Attach photos"}
        </button>
      </form>
    </details>
  );
}

/** "Move to another yard" dropdown for boxes that are at a yard. */
export function MoveYardForm({ action, yards, currentId }: {
  action: Action;
  yards: { id: string; name: string }[];
  currentId: string | null;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const others = yards.filter((y) => y.id !== currentId);
  if (others.length === 0) return null;
  return (
    <form action={formAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <SelectField
        name="yardId"
        label="Move to another yard"
        defaultValue={state.values?.yardId ?? others[0].id}
        options={others.map((y) => ({ value: y.id, label: y.name }))}
      />
      <TextField name="note" label="Note (optional)" className="min-w-0 flex-1 basis-40" />
      <button type="submit" disabled={pending} className={btn.secondary}>
        {pending ? "Moving…" : "Move box"}
      </button>
      <div className="basis-full">
        <Status state={state} />
      </div>
    </form>
  );
}
