"use client";
// Add / edit customer form.
import Link from "next/link";
import { useActionState, useState } from "react";
import { AddressFields } from "@/components/address-fields";
import { FieldGroup, FormError, SelectField, TextArea, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";
import type { Address, Place } from "@/lib/places";
import { DOOR_FACING_OPTIONS } from "@/lib/labels";

type Values = Partial<Record<string, string | null>>;

export function CustomerForm({ action, categories, places, initial, cancelHref, submitLabel, withSite = false }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  categories: { id: string; name: string }[];
  places: Place[];
  initial?: Values;
  cancelHref: string;
  submitLabel: string;
  /** New customers: also offer a first job site (saved together). */
  withSite?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  // After an error, show what was typed; otherwise the saved values.
  const v = (name: string) => state.values?.[name] ?? initial?.[name] ?? "";
  const err = (name: string) => state.fieldErrors?.[name];
  const [address, setAddress] = useState<Address>({ line1: v("addressLine1"), line2: v("addressLine2"), city: v("city"), state: v("state"), postalCode: v("postalCode") });

  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="Customer" description="Enter a person's name, a business name, or both.">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField name="firstName" label="First name" defaultValue={v("firstName")} error={err("firstName")} autoComplete="off" />
          <TextField name="lastName" label="Last name" defaultValue={v("lastName")} error={err("lastName")} autoComplete="off" />
          <TextField
            name="businessName"
            label="Business name"
            hint="For remodelers and contractors"
            defaultValue={v("businessName")}
            error={err("businessName")}
            autoComplete="off"
          />
          <SelectField
            name="categoryId"
            label="Category"
            defaultValue={v("categoryId")}
            error={err("categoryId")}
            emptyLabel="— Choose —"
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>
      </FieldGroup>

      <FieldGroup title="Contact">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField name="phone" label="Phone" type="tel" inputMode="tel" defaultValue={v("phone")} error={err("phone")} />
          <TextField name="email" label="Email" type="email" inputMode="email" defaultValue={v("email")} error={err("email")} />
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-800 dark:text-zinc-200">
          <input
            type="checkbox"
            name="remindersOn"
            defaultChecked={state.values ? state.values.remindersOn === "on" : initial?.remindersOn !== "false"}
          />
          Send appointment reminders (day before and “on our way”)
        </label>
        <label className="flex items-start gap-2 text-sm text-zinc-800 dark:text-zinc-200">
          <input type="checkbox" name="textsOk" defaultChecked={state.values ? state.values.textsOk === "on" : initial?.textsOk === "true"} className="mt-1" />
          <span>
            Customer agreed to get texts (reminders and invoices)
            <span className="block text-xs text-zinc-600 dark:text-zinc-400">Only tick this if they said yes. They can reply STOP at any time.</span>
          </span>
        </label>
      </FieldGroup>

      <FieldGroup title="Address">
        <AddressFields names={{ line1: "addressLine1", line2: "addressLine2", city: "city", state: "state", postalCode: "postalCode" }} value={v} error={err} places={places} onAddress={setAddress} />
      </FieldGroup>

      {withSite && (
        <details
          open={Boolean(v("site_siteAddressLine1") || v("site_name") || v("site_siteCity"))}
          className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"
        >
          <summary className="cursor-pointer font-medium text-zinc-900 dark:text-zinc-100">First job site (optional)</summary>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">Where the box goes. Saved as a quote until you choose a box.</p>
          <div className="mt-3 space-y-3">
            <AddressFields
              names={{ line1: "site_siteAddressLine1", line2: "site_siteAddressLine2", city: "site_siteCity", state: "site_siteState", postalCode: "site_sitePostalCode" }}
              value={v}
              places={places}
              copyFrom={address}
              copyLabel="Same as the customer's address"
            >
            <TextField className="sm:col-span-6" name="site_name" label="Job site name (optional)" hint="Leave empty to use the street address" placeholder="e.g. 12 Oak St – water damage" defaultValue={v("site_name")} />
            <TextField className="sm:col-span-3" name="site_accessCode" label="Gate / access code" defaultValue={v("site_accessCode")} />
            <TextField className="sm:col-span-3" name="site_customerReference" label="PO / claim number" defaultValue={v("site_customerReference")} />
            <SelectField
              className="sm:col-span-6"
              name="site_doorFacing"
              label="Doors facing"
              defaultValue={v("site_doorFacing")}
              emptyLabel="— Ask the customer —"
              options={DOOR_FACING_OPTIONS}
            />
            <TextArea className="sm:col-span-6" name="site_placementInstructions" label="Where to place the box" rows={2} defaultValue={v("site_placementInstructions")} />
            </AddressFields>
            <button type="submit" name="next" value="boxes" disabled={pending} className={btn.primary}>
              Save and choose boxes →
            </button>
          </div>
        </details>
      )}

      <FieldGroup title="Notes">
        <TextArea name="notes" label="General notes about this customer" defaultValue={v("notes")} error={err("notes")} />
      </FieldGroup>

      {state.duplicate ? (
        <div role="alert" className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <p>
            <strong>{state.duplicate.name}</strong> already has this {state.duplicate.match}. Is it the same customer?
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/customers/${state.duplicate.id}`} className={btn.primary}>
              Open {state.duplicate.name}
            </Link>
            <button type="submit" name="saveAnyway" value="1" disabled={pending} className={btn.secondary}>
              No, save as a new customer
            </button>
          </div>
        </div>
      ) : (
        <FormError error={state.error} />
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : submitLabel}
        </button>
        <Link href={cancelHref} className={btn.secondary}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
