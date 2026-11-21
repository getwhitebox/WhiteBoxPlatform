"use server";
// Form actions for scheduling trips.
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import {
  cancelJob,
  completeJob,
  completeSchema,
  markOnMyWay,
  moveStop,
  rescheduleJob,
  rescheduleSchema,
  scheduleJob,
  scheduleSchema,
} from "@/server/jobs";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

function refresh(rentalId?: string | null) {
  revalidatePath("/schedule");
  if (rentalId) revalidatePath(`/rentals/${rentalId}`);
}

export async function scheduleJobAction(rentalId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = scheduleSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => scheduleJob(session, rentalId, parsed.data).then(() => {}), values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Trip scheduled." };
}

export async function rescheduleAction(jobId: string, rentalId: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = rescheduleSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => rescheduleJob(session, jobId, parsed.data), values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Trip updated." };
}

export async function cancelJobAction(jobId: string): Promise<ActionState> {
  const session = await requireSession();
  let rentalId: string | null = null;
  const failed = await runAction(async () => {
    rentalId = await cancelJob(session, jobId);
  });
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Trip cancelled." };
}

export async function moveStopAction(jobId: string, direction: "up" | "down") {
  const session = await requireSession();
  await runAction(() => moveStop(session, jobId, direction));
  refresh();
}

export async function onMyWayAction(jobId: string): Promise<ActionState> {
  const session = await requireSession();
  let rentalId: string | null = null;
  const failed = await runAction(async () => {
    rentalId = await markOnMyWay(session, jobId);
  });
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Marked on the way." };
}

export async function completeJobAction(jobId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = completeSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let rentalId: string | null = null;
  const failed = await runAction(async () => {
    rentalId = await completeJob(session, jobId, parsed.data);
  }, values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Trip completed." };
}
