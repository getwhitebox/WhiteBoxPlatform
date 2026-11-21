"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { saveYard, setYardArchived, yardSchema } from "@/server/yards";
import { canManageSettings } from "@/server/permissions";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function saveYardAction(id: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = yardSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => saveYard(session, id, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  revalidatePath("/settings/yards");
  return { message: id ? "Saved." : "Yard added." };
}

export async function archiveYardAction(id: string, archived: boolean): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => setYardArchived(session, id, archived, canManageSettings(session)));
  if (failed) return failed;
  revalidatePath("/settings/yards");
  return {};
}
