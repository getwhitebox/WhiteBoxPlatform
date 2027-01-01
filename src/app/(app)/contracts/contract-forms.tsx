"use client";
import { useActionState } from "react";
import { ContractEditor } from "@/components/contract-editor";
import { FormError, SelectField, TextField } from "@/components/form-fields";
import { SubmitButton } from "@/components/submit-button";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function Saved({ state }: { state: ActionState }) {
  return state.message && !state.error ? <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span> : null;
}

export function TemplateForm({ action, initial }: { action: Action; initial: { name: string; body: string } }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      <TextField name="name" label="Contract title" hint="Customers see this, e.g. Rental and storage agreement" required defaultValue={state.values?.name ?? initial.name} error={state.fieldErrors?.name} />
      <ContractEditor initial={state.values?.body ?? initial.body} stage="template" error={state.fieldErrors?.body} />
      <FormError error={state.error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : "Save wording"}
        </button>
        <Saved state={state} />
      </div>
    </form>
  );
}

export function NewContractForm({ action, projectId, initial }: { action: Action; projectId: string; initial: { title: string; body: string } }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="projectId" value={projectId} />
      <TextField name="title" label="Contract title" required defaultValue={state.values?.title ?? initial.title} error={state.fieldErrors?.title} />
      <ContractEditor initial={state.values?.body ?? initial.body} stage="send" error={state.fieldErrors?.body} />
      <FormError error={state.error} />
      <button type="submit" disabled={pending} className={btn.primary}>
        {pending ? "Creating…" : "Create contract"}
      </button>
    </form>
  );
}

/** Which wording and job site to start from. Reloads the page with them filled in. */
export function ChooseForm({ customer, templates, sites, template, site }: { customer: string; templates: { id: string; name: string }[]; sites: { id: string; name: string }[]; template: string; site: string }) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="customer" value={customer} />
      <SelectField name="template" label="Contract wording" defaultValue={template} options={templates.map((t) => ({ value: t.id, label: t.name }))} />
      <SelectField name="site" label="Job site" defaultValue={site} emptyLabel="No job site" options={sites.map((s) => ({ value: s.id, label: s.name }))} />
      <button type="submit" className={btn.secondary}>
        Fill in details
      </button>
    </form>
  );
}

export function SendContractForm({ action, defaultTo, sentBefore }: { action: Action; defaultTo: string; sentBefore: boolean }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <TextField className="min-w-64 flex-1" name="to" label="Email to" type="email" defaultValue={state.values?.to ?? defaultTo} error={state.fieldErrors?.to} />
      <button type="submit" disabled={pending} className={btn.primary}>
        {pending ? "Sending…" : sentBefore ? "Send again" : "Email for signature"}
      </button>
      <Saved state={state} />
      <div className="basis-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function VoidContractForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <TextField className="min-w-64 flex-1" name="reason" label="Reason (optional)" />
      <SubmitButton label="Void contract" busyLabel="Voiding…" pending={pending} className={btn.danger} confirm="Void this contract? The signing link will stop working. This can't be undone." />
      <div className="basis-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}
