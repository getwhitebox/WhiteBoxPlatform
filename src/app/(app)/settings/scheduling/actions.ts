"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { saveScheduleSettings, settingsSchema } from "@/server/jobs";
import { canManageSettings } from "@/server/permissions";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function saveScheduleSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = settingsSchema.safeParse({ ...values, workDays: formData.getAll("workDays") });
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => saveScheduleSettings(session, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  revalidatePath("/settings/scheduling");
  return { message: "Scheduling settings saved." };
}
