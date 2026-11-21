"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { reminderSettingsSchema, saveReminderSettings } from "@/server/reminders";
import { canManageSettings } from "@/server/permissions";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function saveReminderSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = reminderSettingsSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => saveReminderSettings(session, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  revalidatePath("/settings/reminders");
  return { message: "Reminder settings saved." };
}
