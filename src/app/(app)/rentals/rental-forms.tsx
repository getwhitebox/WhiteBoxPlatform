"use client";
// Forms for adding boxes to a job site and moving rented boxes.
import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { fieldClass, FieldGroup, FormError, SelectField, TextArea, TextField } from "@/components/form-fields";
import { Badge, btn } from "@/components/ui";
import { CLEANLINESS_LABELS, DOOR_FACING_OPTIONS, ISSUE_SEVERITY_LABELS, ISSUE_TYPE_LABELS } from "@/lib/labels";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const PERIODS = [
  { value: "MONTHLY", label: "per month" },
  { value: "WEEKLY", label: "per week" },
  { value: "DAILY", label: "per day" },
];

type BoxOption = {
  id: string;
  unitNumber: string;
  typeName: string;
  location: string | null;
  issues: { type: string; severity: string }[];
  defaults: { rate: number | null; delivery: number | null; pickup: number | null };
};

export function AddBoxesForm({ action, boxes, today, cancelHref, placementDefault, doorDefault, days, nextWorkDay }: {
  action: Action;
  boxes: BoxOption[];
  today: string;
  /** The coming days: closed or not, and trips already planned. */
  days: Record<string, { closed: boolean; trips: number }>;
  nextWorkDay: string;
  cancelHref: string;
  placementDefault: string;
  doorDefault: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [already, setAlready] = useState(false);
  const [scheduleIt, setScheduleIt] = useState(true);
  const [date, setDate] = useState(nextWorkDay);
  const day = days[date];
  const dayNote = date && date < today ? "That date has passed." : day?.closed ? "You're closed that day." : day?.trips ? `${day.trips} trip${day.trips === 1 ? "" : "s"} already planned that day.` : undefined;
  const nextFree = boxes.find((b) => !selected.includes(b.id) && b.issues.length === 0);
  const shown = useMemo(
    () => boxes.filter((b) => b.unitNumber.toLowerCase().includes(filter.trim().toLowerCase())),
    [boxes, filter],
  );
  const firstDefaults = (boxes.find((b) => selected.includes(b.id)) ?? boxes[0])?.defaults;
  const v = (n: string, fallback = "") => state.values?.[n] ?? fallback;
  const withIssues = boxes.filter((b) => selected.includes(b.id) && b.issues.length > 0);

  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title={`1. Choose boxes (${selected.length} selected)`} description="Only available boxes are listed.">
        {selected.map((id) => (
          <input key={id} type="hidden" name="containerIds" value={id} />
        ))}
        {nextFree && (
          <button type="button" onClick={() => setSelected((s) => [...s, nextFree.id])} className={btn.secondary}>
            {selected.length ? "Add" : "Pick"} the next good box ({nextFree.unitNumber})
          </button>
        )}
        <input
          aria-label="Filter boxes"
          placeholder="Type to filter, e.g. WB01"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className={`${fieldClass} max-w-xs`}
        />
        {boxes.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">No boxes are available right now.</p>
        ) : (
          <ul className="grid max-h-80 grid-cols-2 gap-2 overflow-auto sm:grid-cols-4">
            {shown.map((b) => {
              const on = selected.includes(b.id);
              return (
                <li key={b.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSelected((s) => (on ? s.filter((x) => x !== b.id) : [...s, b.id]))}
                    className={
                      "w-full rounded-xl p-2 text-left ring-1 " +
                      (on
                        ? "bg-brand text-white ring-brand"
                        : "bg-white ring-zinc-300 hover:bg-zinc-50 dark:bg-zinc-900 dark:ring-zinc-700")
                    }
                  >
                    <span className="block font-semibold tabular-nums">{b.unitNumber}</span>
                    <span className="block text-xs opacity-75">{b.location ?? b.typeName}</span>
                    {b.issues.length > 0 && <span className="mt-1 block text-xs font-medium text-amber-600">⚠ {b.issues.length} open issue{b.issues.length > 1 ? "s" : ""}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {withIssues.length > 0 && (
          <div role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <p className="font-medium">Heads up: some chosen boxes have open condition issues.</p>
            <ul className="mt-1 list-disc pl-5">
              {withIssues.map((b) => (
                <li key={b.id}>
                  {b.unitNumber}:{" "}
                  {b.issues.map((i) => `${ISSUE_TYPE_LABELS[i.type as keyof typeof ISSUE_TYPE_LABELS]} (${ISSUE_SEVERITY_LABELS[i.severity as keyof typeof ISSUE_SEVERITY_LABELS].toLowerCase()})`).join(", ")}
                </li>
              ))}
            </ul>
          </div>
        )}
        {state.fieldErrors?.containerIds && <p className="text-sm text-red-700">{state.fieldErrors.containerIds[0]}</p>}
      </FieldGroup>

      <FieldGroup title="2. Price" description="Filled in from your defaults in Settings. Applies to each chosen box.">
        <div className="grid gap-3 sm:grid-cols-4">
          <TextField
            key={`rate-${firstDefaults?.rate}`}
            name="rate"
            label="Rate ($)"
            required
            inputMode="decimal"
            defaultValue={v("rate", dollars(firstDefaults?.rate ?? null))}
            error={state.fieldErrors?.rate}
          />
          <SelectField name="ratePeriod" label="Per" defaultValue={v("ratePeriod", "MONTHLY")} options={PERIODS} />
          <TextField key={`d-${firstDefaults?.delivery}`} name="deliveryFee" label="Delivery fee ($)" inputMode="decimal" defaultValue={v("deliveryFee", dollars(firstDefaults?.delivery ?? null))} error={state.fieldErrors?.deliveryFee} />
          <TextField key={`p-${firstDefaults?.pickup}`} name="pickupFee" label="Pickup fee ($)" inputMode="decimal" defaultValue={v("pickupFee", dollars(firstDefaults?.pickup ?? null))} error={state.fieldErrors?.pickupFee} />
        </div>
      </FieldGroup>

      <FieldGroup title="3. Delivery">
        <label className="flex items-center gap-2 text-sm text-zinc-800 dark:text-zinc-200">
          <input type="checkbox" name="alreadyDelivered" checked={already} onChange={(e) => setAlready(e.target.checked)} />
          <span>This box is <strong>already at the customer</strong> (entering an existing rental)</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {already ? (
            <TextField name="deliveredOn" label="Date it was delivered" type="date" required defaultValue={v("deliveredOn")} error={state.fieldErrors?.deliveredOn} />
          ) : (
            <>
              <TextField name="plannedStartDate" label="Delivery date" type="date" required={scheduleIt} value={date} onValue={setDate} hint={dayNote} error={state.fieldErrors?.plannedStartDate} />
              {scheduleIt && <TextField name="plannedTime" label="Arrival time (optional)" type="time" defaultValue={v("plannedTime")} error={state.fieldErrors?.plannedTime} />}
              <label className="flex items-start gap-2 text-sm text-zinc-800 sm:col-span-2 dark:text-zinc-200">
                <input type="checkbox" name="scheduleDelivery" checked={scheduleIt} onChange={(e) => setScheduleIt(e.target.checked)} />
                <span>
                  Put the delivery on the schedule now
                  <span className="block text-zinc-600 dark:text-zinc-400">This also creates the first invoice, the same as scheduling it later.</span>
                </span>
              </label>
            </>
          )}
          <SelectField name="doorFacing" label="Doors facing" defaultValue={v("doorFacing", doorDefault)} emptyLabel="— Ask the customer —" options={DOOR_FACING_OPTIONS} />
          <TextArea className="sm:col-span-2" name="placementNotes" label="Placement notes for this box (optional)" defaultValue={v("placementNotes", placementDefault)} rows={2} />
        </div>
      </FieldGroup>

      <FormError error={state.error} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending || selected.length === 0} className={btn.primary}>
          {pending ? "Saving…" : already ? `Add ${selected.length || ""} existing rental${selected.length === 1 ? "" : "s"}` : `Reserve ${selected.length || ""} box${selected.length === 1 ? "" : "es"}${scheduleIt ? " and schedule" : ""}`}
        </button>
        <Link href={cancelHref} className={btn.secondary}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** One movement step: deliver, to storage, from storage, or pick up. */
export function MoveForm({ action, title, description, today, yards, needsYard, toChoice, withCleanliness, submitLabel }: {
  action: Action;
  title: string;
  description?: string;
  today: string;
  yards?: { id: string; name: string }[];
  needsYard?: boolean;
  toChoice?: boolean;
  withCleanliness?: boolean;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <details className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950" open={Boolean(state.error)}>
      <summary className="cursor-pointer font-medium text-zinc-900 dark:text-zinc-100">{title}</summary>
      {description && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{description}</p>}
      <form action={formAction} className="mt-3 grid gap-3 sm:grid-cols-2">
        <TextField name="date" label="Date" type="date" required defaultValue={state.values?.date ?? today} error={state.fieldErrors?.date} />
        {needsYard && yards && (
          <SelectField name="yardId" label="Yard" defaultValue={state.values?.yardId ?? yards[0]?.id} options={yards.map((y) => ({ value: y.id, label: y.name }))} />
        )}
        {toChoice && (
          <SelectField
            name="to"
            label="Deliver to"
            options={[
              { value: "NEW_ADDRESS", label: "Customer's new address" },
              { value: "SITE", label: "Back to the original address" },
            ]}
          />
        )}
        {withCleanliness && (
          <SelectField
            name="cleanliness"
            label="Condition check"
            emptyLabel="— Skip —"
            options={Object.entries(CLEANLINESS_LABELS).map(([value, label]) => ({ value, label }))}
          />
        )}
        <TextField className="sm:col-span-2" name="note" label="Note (optional)" />
        <div className="space-y-2 sm:col-span-2">
          <FormError error={state.error} />
          <button type="submit" disabled={pending} className={btn.primary}>
            {pending ? "Saving…" : submitLabel}
          </button>
        </div>
      </form>
    </details>
  );
}

export function TermsForm({ action, initial }: { action: Action; initial: Record<string, string> }) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (n: string) => state.values?.[n] ?? initial[n] ?? "";
  return (
    <details open={Boolean(state.error)}>
      <summary className={`${btn.link} cursor-pointer`}>Edit price & notes</summary>
      <form action={formAction} className="mt-3 grid gap-3 sm:grid-cols-4">
        <TextField name="rate" label="Rate ($)" required inputMode="decimal" defaultValue={v("rate")} error={state.fieldErrors?.rate} />
        <SelectField name="ratePeriod" label="Per" defaultValue={v("ratePeriod")} options={PERIODS} />
        <TextField name="deliveryFee" label="Delivery fee ($)" inputMode="decimal" defaultValue={v("deliveryFee")} />
        <TextField name="pickupFee" label="Pickup fee ($)" inputMode="decimal" defaultValue={v("pickupFee")} />
        <TextField className="sm:col-span-2" name="plannedEndDate" label="Expected end date" type="date" defaultValue={v("plannedEndDate")} />
        <SelectField className="sm:col-span-2" name="doorFacing" label="Doors facing" defaultValue={v("doorFacing")} emptyLabel="— Not set —" options={DOOR_FACING_OPTIONS} />
        <TextArea className="sm:col-span-4" name="placementNotes" label="Placement notes" rows={2} defaultValue={v("placementNotes")} />
        <TextArea className="sm:col-span-4" name="notes" label="Notes" rows={2} defaultValue={v("notes")} />
        <div className="flex items-center gap-3 sm:col-span-4">
          <button type="submit" disabled={pending} className={btn.primary}>
            {pending ? "Saving…" : "Save"}
          </button>
          {state.message && !state.error && <Badge tone="green">{state.message}</Badge>}
          <FormError error={state.error} />
        </div>
      </form>
    </details>
  );
}
