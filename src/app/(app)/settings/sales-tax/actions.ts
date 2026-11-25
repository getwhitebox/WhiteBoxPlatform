"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { addTaxRate, saveTaxArea, taxAreaSchema, taxRateSchema } from "@/server/tax-settings";
import { canManageSettings } from "@/server/permissions";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function saveTaxAreaAction(id: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = taxAreaSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(async () => { await saveTaxArea(session, id, parsed.data, canManageSettings(session)); }, values);
  if (failed) return failed;
  revalidatePath("/settings/sales-tax");
  return { message: id ? "Saved." : "Tax area added." };
}

export async function addTaxRateAction(taxAreaId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = taxRateSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(async () => { await addTaxRate(session, taxAreaId, parsed.data, canManageSettings(session)); }, values);
  if (failed) return failed;
  revalidatePath("/settings/sales-tax");
  return { message: "Rate saved." };
}
