"use server";
// Form actions for customers, their contacts and notes.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import {
  createCustomer,
  customerSchema,
  findSameCustomer,
  setCustomerArchived,
  updateCustomer,
} from "@/server/customers";
import { addContact, addNote, archiveContact, contactSchema, noteSchema } from "@/server/contacts-notes";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";
import { createJobSite, jobSiteSchema } from "@/server/job-sites";
import { extractIntake } from "@/server/intake";
import { formatPhone } from "@/lib/format";

/** "site_*" fields of the new-customer form → a job site, if any were filled in. */
function siteValues(values: Record<string, string>) {
  const site: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) if (k.startsWith("site_") && v.trim()) site[k.slice(5)] = v;
  if (!Object.keys(site).some((k) => k !== "state")) return null; // only the default "UT"
  return { status: "QUOTE", ...site, name: site.name || site.siteAddressLine1 || "Job site" };
}

export async function createCustomerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = customerSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  // Optional first job site (filled in from call notes) – checked before anything is saved.
  const site = siteValues(values);
  const parsedSite = site ? jobSiteSchema.safeParse(site) : null;
  if (parsedSite && !parsedSite.success) {
    return { error: "Please check the job site details.", values };
  }

  const toBoxes = values.next === "boxes";
  if (toBoxes && !site) return { error: "Fill in the job site's address first, then choose boxes.", values };

  let id = "";
  let siteId = "";
  let duplicate: ActionState["duplicate"] | null = null;
  const failed = await runAction(async () => {
    if (!values.saveAnyway) duplicate = await findSameCustomer(session, parsed.data);
    if (duplicate) return;
    id = (await createCustomer(session, parsed.data)).id;
    if (parsedSite?.success) siteId = (await createJobSite(session, id, parsedSite.data)).id;
  }, values);
  if (failed) return failed;
  if (duplicate) return { error: "This customer may already be saved.", duplicate, values };
  // With a job site, carry on where the work continues.
  redirect(toBoxes ? `/sites/${siteId}/add-boxes?done=to-boxes` : siteId ? `/sites/${siteId}?done=customer` : `/customers/${id}?done=customer`);
}

export type IntakeState = { error?: string; draft?: Record<string, string>; stillToAsk?: string[]; version?: number };

/** Reads call notes with the AI helper and returns a draft for the form. Saves nothing. */
export async function fillFromNotesAction(prev: IntakeState, formData: FormData): Promise<IntakeState> {
  const session = await requireSession();
  const notes = String(formData.get("callNotes") ?? "");
  let result: Awaited<ReturnType<typeof extractIntake>> | null = null;
  const failed = await runAction(async () => {
    result = await extractIntake(session, notes);
  });
  if (failed || !result) return { error: failed?.error ?? "Something went wrong.", draft: prev.draft, version: prev.version };
  const { draft: d, categoryId } = result as Awaited<ReturnType<typeof extractIntake>>;
  const clean = (o: Record<string, unknown>, prefix = "") =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [prefix + k, String(v).trim()]));
  const c = d.customer;
  const s = d.jobSite;
  const wanted = [d.request.boxes ? `${d.request.boxes} box${d.request.boxes === 1 ? "" : "es"}` : null, d.request.deliveryDate ? `delivery ${d.request.deliveryDate}` : null]
    .filter(Boolean)
    .join(", ");
  const draft: Record<string, string> = {
    ...clean({ firstName: c.firstName, lastName: c.lastName, businessName: c.businessName, phone: c.phone ? formatPhone(c.phone) : null, email: c.email, addressLine1: c.addressLine1, addressLine2: c.addressLine2, city: c.city, state: c.state, postalCode: c.postalCode }),
    ...(categoryId ? { categoryId } : {}),
    notes: [wanted ? `Wants: ${wanted}.` : null, d.request.summary].filter(Boolean).join(" "),
    ...(s.mentioned
      ? clean(
          {
            name: s.name,
            siteAddressLine1: s.addressLine1,
            siteAddressLine2: s.addressLine2,
            siteCity: s.city,
            siteState: s.state,
            sitePostalCode: s.postalCode,
            placementInstructions: s.placementInstructions,
            accessCode: s.accessCode,
            doorFacing: s.doorFacing,
            customerReference: s.customerReference,
          },
          "site_",
        )
      : {}),
  };
  return { draft, stillToAsk: d.stillToAsk, version: (prev.version ?? 0) + 1 };
}

export async function updateCustomerAction(
  id: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = customerSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);

  const failed = await runAction(() => updateCustomer(session, id, parsed.data).then(() => {}), values);
  if (failed) return failed;
  redirect(`/customers/${id}?done=customer`);
}

export async function archiveCustomerAction(id: string, archived: boolean): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => setCustomerArchived(session, id, archived));
  if (failed) return failed;
  revalidatePath(`/customers/${id}`);
  return { message: archived ? "Customer archived." : "Customer restored." };
}

export async function addContactAction(
  customerId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = contactSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);

  const failed = await runAction(() => addContact(session, customerId, parsed.data), values);
  if (failed) return failed;
  revalidatePath(`/customers/${customerId}`);
  return { message: "Contact added." };
}

export async function archiveContactAction(contactId: string, customerId: string) {
  const session = await requireSession();
  await runAction(() => archiveContact(session, contactId).then(() => {}));
  revalidatePath(`/customers/${customerId}`);
}

export async function addCustomerNoteAction(
  customerId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = noteSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);

  const failed = await runAction(
    () => addNote(session, { type: "CUSTOMER", id: customerId }, parsed.data.body),
    values,
  );
  if (failed) return failed;
  revalidatePath(`/customers/${customerId}`);
  return { message: "Note added." };
}
