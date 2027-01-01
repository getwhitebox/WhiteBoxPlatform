"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { archiveTemplate, contractSchema, createContract, emailContract, saveTemplate, sendContractSchema, templateSchema, voidContract, voidContractSchema } from "@/server/contracts";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { canManageSettings } from "@/server/permissions";
import { runAction } from "@/server/run-action";

export async function saveTemplateAction(id: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = templateSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => saveTemplate(session, id, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  revalidatePath("/settings/contracts");
  if (!id) redirect("/settings/contracts");
  return { message: "Wording saved. Contracts already made keep their old wording.", values };
}

export async function archiveTemplateAction(id: string): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => archiveTemplate(session, id, canManageSettings(session)));
  if (failed) return failed;
  revalidatePath("/settings/contracts");
  return {};
}

export async function createContractAction(customerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = contractSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let id = "";
  const failed = await runAction(async () => {
    id = await createContract(session, customerId, parsed.data);
  }, values);
  if (failed) return failed;
  redirect(`/contracts/${id}?done=contract`);
}

export async function emailContractAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = sendContractSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => emailContract(session, id, parsed.data.to), values);
  if (failed) return failed;
  revalidatePath(`/contracts/${id}`);
  return { message: "Contract emailed." };
}

export async function voidContractAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = voidContractSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => voidContract(session, id, parsed.data.reason), values);
  if (failed) return failed;
  revalidatePath(`/contracts/${id}`);
  return {};
}
