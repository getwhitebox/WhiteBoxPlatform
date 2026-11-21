"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { containerTypeSchema, saveContainerType } from "@/server/rentals";
import { canManageSettings } from "@/server/permissions";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function saveContainerTypeAction(
  id: string | null,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = containerTypeSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => saveContainerType(session, id, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  revalidatePath("/settings/container-types");
  return { message: id ? "Saved." : "Container type added." };
}
