"use server";
// Form actions for invoices.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import {
  addInvoiceLine,
  billingSettingsSchema,
  createFirstInvoiceNow,
  createManualInvoice,
  lineSchema,
  manualInvoiceSchema,
  parseLines,
  paymentSchema,
  recordPayment,
  removeInvoiceLine,
  rentalBillingSchema,
  runBillingNow,
  saveBillingSettings,
  sendInvoice,
  setRentalBilling,
  voidInvoice,
} from "@/server/invoices";
import { canManageSettings } from "@/server/permissions";
import { formValues, optionalEmail, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

const refresh = (invoiceId: string) => {
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
};

export async function createInvoiceAction(customerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = manualInvoiceSchema.safeParse(values);
  const { lines, errors } = parseLines(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  if (Object.keys(errors).length) return { error: "Please fix the highlighted charges.", fieldErrors: errors, values };
  if (lines.length === 0) return { error: "Add at least one charge.", values };
  let id = "";
  const failed = await runAction(async () => {
    id = await createManualInvoice(session, customerId, parsed.data, lines);
  }, values);
  if (failed) return failed;
  redirect(`/invoices/${id}?done=invoice`);
}

export async function addLineAction(invoiceId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = lineSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => addInvoiceLine(session, invoiceId, parsed.data), values);
  if (failed) return failed;
  refresh(invoiceId);
  return { message: "Charge added." };
}

export async function removeLineAction(invoiceId: string, lineId: string): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => removeInvoiceLine(session, invoiceId, lineId));
  if (failed) return failed;
  refresh(invoiceId);
  return {};
}

export async function voidInvoiceAction(invoiceId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 300) || null;
  const failed = await runAction(() => voidInvoice(session, invoiceId, reason));
  if (failed) return failed;
  refresh(invoiceId);
  return { message: "Invoice voided." };
}

export async function recordPaymentAction(invoiceId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = paymentSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => recordPayment(session, invoiceId, parsed.data), values);
  if (failed) return failed;
  refresh(invoiceId);
  return { message: "Payment recorded." };
}

export async function sendInvoiceAction(invoiceId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = z.object({ to: optionalEmail }).safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => sendInvoice(session, invoiceId, parsed.data.to), values);
  if (failed) return failed;
  refresh(invoiceId);
  return { message: "Invoice emailed." };
}

export async function runBillingAction(): Promise<ActionState> {
  const session = await requireSession();
  let result: Awaited<ReturnType<typeof runBillingNow>> | undefined;
  const failed = await runAction(async () => {
    result = await runBillingNow(session);
  });
  if (failed) return failed;
  revalidatePath("/invoices");
  if (!result || "off" in result) return { message: "Automatic billing is turned off in Settings → Billing." };
  return { message: result.charges === 0 ? "Nothing new to bill today." : `Added ${result.charges} monthly charge${result.charges === 1 ? "" : "s"}.` };
}

// ------------------------------------------------------------- rentals ---

export async function rentalBillingAction(rentalId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = rentalBillingSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => setRentalBilling(session, rentalId, parsed.data), values);
  if (failed) return failed;
  revalidatePath(`/rentals/${rentalId}`);
  return { message: "Billing saved." };
}

export async function firstInvoiceAction(rentalId: string): Promise<ActionState> {
  const session = await requireSession();
  let id = "";
  const failed = await runAction(async () => {
    id = await createFirstInvoiceNow(session, rentalId);
  });
  if (failed) return failed;
  redirect(`/invoices/${id}`);
}

// ------------------------------------------------------------- settings ---

export async function saveBillingSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = billingSettingsSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => saveBillingSettings(session, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  revalidatePath("/settings/billing");
  return { message: "Billing settings saved." };
}
