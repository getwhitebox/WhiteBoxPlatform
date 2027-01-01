"use client";
// Add / edit job site form.
import Link from "next/link";
import { useActionState } from "react";
import { AddressFields } from "@/components/address-fields";
import { FieldGroup, FormError, SelectField, TextArea, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";
import type { Address, Place } from "@/lib/places";
import { DOOR_FACING_OPTIONS } from "@/lib/labels";

type Values = Partial<Record<string, string | null>>;

const STATUS_OPTIONS = [
  { value: "QUOTE", label: "Quote (not booked yet)" },
  { value: "ACTIVE", label: "Active" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];

export function JobSiteForm({ action, initial, customerAddress, cancelHref, submitLabel, places, taxAreas = [] }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  initial?: Values;
  places: Place[];
  /** Sales tax areas to choose from (empty list = no choice shown). */
  taxAreas?: { id: string; name: string; code: string }[];
  /** The customer's own address, for the "same as customer" button. */
  customerAddress?: Address;
  cancelHref: string;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (name: string) => state.values?.[name] ?? initial?.[name] ?? "";
  const err = (name: string) => state.fieldErrors?.[name];
  const hasNewAddress = Boolean(v("newAddressLine1") || v("newCity"));
  const areaOptions = taxAreas.map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }));

  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <FieldGroup title="Delivery address" description="Where the box is dropped off.">
        <AddressFields names={{ line1: "siteAddressLine1", line2: "siteAddressLine2", city: "siteCity", state: "siteState", postalCode: "sitePostalCode" }} value={v} error={err} places={places} copyFrom={customerAddress}>
          {taxAreas.length > 0 && (
            <SelectField
              className="sm:col-span-6"
              name="taxAreaId"
              label="Sales tax area"
              defaultValue={v("taxAreaId")}
              emptyLabel="Automatic (from the city)"
              options={areaOptions}
              hint="Choose by hand if the address is outside city limits (e.g. unincorporated Washington County)."
              error={err("taxAreaId")}
            />
          )}
        </AddressFields>
      </FieldGroup>

      <FieldGroup title="Name and status">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            className="sm:col-span-2"
            name="name"
            label="Job site name (optional)"
            hint='Leave empty to use the street address, or add a note, e.g. "12 Oak St – water damage"'
            defaultValue={v("name")}
            error={err("name")}
          />
          <SelectField name="status" label="Status" defaultValue={v("status") || "ACTIVE"} options={STATUS_OPTIONS} />
          <TextField
            name="customerReference"
            label="Customer reference"
            hint="PO, job or insurance-claim number (optional)"
            defaultValue={v("customerReference")}
            error={err("customerReference")}
          />
        </div>
      </FieldGroup>

      <details open={hasNewAddress} className="rounded-2xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <summary className="cursor-pointer font-medium text-zinc-900 dark:text-zinc-100">
          Moving? Add the new address
        </summary>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Where the box goes next, often after a stay in our storage yard. Leave empty if the box stays put.
        </p>
        <div className="mt-3">
          <AddressFields names={{ line1: "newAddressLine1", line2: "newAddressLine2", city: "newCity", state: "newState", postalCode: "newPostalCode" }} value={v} error={err} places={places}>
          {taxAreas.length > 0 && (
            <SelectField
              className="sm:col-span-6"
              name="newTaxAreaId"
              label="Sales tax area of the new address"
              defaultValue={v("newTaxAreaId")}
              emptyLabel="Automatic (from the city)"
              options={areaOptions}
              error={err("newTaxAreaId")}
            />
          )}
          </AddressFields>
        </div>
      </details>

      <FieldGroup title="For the driver">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField name="accessCode" label="Gate / access code" defaultValue={v("accessCode")} />
          <SelectField name="doorFacing" label="Doors facing" defaultValue={v("doorFacing")} emptyLabel="— Ask the customer —" options={DOOR_FACING_OPTIONS} />
          <TextField name="siteContactName" label="Site contact name" defaultValue={v("siteContactName")} />
          <TextField name="siteContactPhone" label="Site contact phone" type="tel" inputMode="tel" defaultValue={v("siteContactPhone")} />
          <TextArea
            className="sm:col-span-2"
            name="placementInstructions"
            label="Placement instructions"
            placeholder="e.g. Left side of driveway, doors facing the street. Watch the sprinkler heads."
            defaultValue={v("placementInstructions")}
          />
        </div>
      </FieldGroup>

      <details open={Boolean(v("startDate") || v("endDate") || v("notes") || err("startDate") || err("endDate"))} className="rounded-2xl bg-white p-4 ring-1 ring-zinc-200 sm:p-5 dark:bg-zinc-900 dark:ring-zinc-800">
        <summary className="font-medium text-zinc-900 dark:text-zinc-100">Dates and notes (optional)</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <TextField name="startDate" label="Start date" type="date" defaultValue={v("startDate")} error={err("startDate")} />
          <TextField name="endDate" label="Expected end date" type="date" defaultValue={v("endDate")} error={err("endDate")} />
          <TextArea className="sm:col-span-2" name="notes" label="Notes" defaultValue={v("notes")} />
        </div>
      </details>

      <FormError error={state.error} />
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
