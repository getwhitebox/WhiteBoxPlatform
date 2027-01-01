"use client";
// Add customer, with an optional AI helper that fills the form from call notes.
import { useActionState } from "react";
import { fieldClass, FormError } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";
import type { Place } from "@/lib/places";
import type { IntakeState } from "../actions";
import { CustomerForm } from "../customer-form";

export function NewCustomerFlow({ createAction, fillAction, categories, places, prefill, aiReady, maxNotes }: {
  createAction: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  fillAction: (prev: IntakeState, formData: FormData) => Promise<IntakeState>;
  categories: { id: string; name: string }[];
  places: Place[];
  /** From a link, e.g. the phone number of an unknown text. */
  prefill: Record<string, string>;
  aiReady: boolean;
  maxNotes: number;
}) {
  const [intake, fill, reading] = useActionState(fillAction, {});

  return (
    <div className="space-y-4">
      {aiReady && (
        <form action={fill} className="max-w-3xl space-y-2 rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
          <label htmlFor="callNotes" className="block font-medium text-zinc-900 dark:text-zinc-100">
            Fill in from call notes <span className="text-xs font-normal text-zinc-600 dark:text-zinc-400">(AI helper)</span>
          </label>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Type or paste rough notes, an email or a text message. The form below is filled in for you to check – nothing is saved until you click Save.
          </p>
          <textarea
            id="callNotes"
            name="callNotes"
            rows={4}
            maxLength={maxNotes}
            placeholder="e.g. Mike Jensen 435-555-0101, water damage at 12 Oak St St George, needs 2 boxes Friday, insurance claim 88123, gate code 4321"
            className={fieldClass}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={reading} className={btn.secondary}>
              {reading ? "Reading the notes…" : "Fill in the form"}
            </button>
            {intake.version && !intake.error && !reading && (
              <span className="text-sm text-emerald-700 dark:text-emerald-300">Filled in – please check every field below before saving.</span>
            )}
          </div>
          <FormError error={intake.error} />
          {intake.stillToAsk && intake.stillToAsk.length > 0 && !reading && (
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <p className="font-medium">Still to ask the customer:</p>
              <ul className="list-disc pl-5">
                {intake.stillToAsk.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          )}
        </form>
      )}
      {/* A new draft re-creates the form with the filled-in values. */}
      <CustomerForm
        key={intake.version ?? 0}
        action={createAction}
        categories={categories}
        places={places}
        cancelHref="/customers"
        submitLabel="Save customer"
        initial={intake.draft ?? prefill}
        withSite
      />
    </div>
  );
}
