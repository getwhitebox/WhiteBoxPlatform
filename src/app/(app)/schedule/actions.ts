"use server";
// Form actions for scheduling trips.
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import {
  dayHoursSchema,
  setDayHours,
  cancelJob,
  completeJob,
  completeSchema,
  insideCheckSchema,
  recordInsideCheck,
  markOnMyWay,
  moveStop,
  rescheduleJob,
  rescheduleSchema,
  scheduleJob,
  scheduleSchema,
} from "@/server/jobs";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";
import { canManageSettings } from "@/server/permissions";
import { sendDayBeforeNow, sendOnMyWay } from "@/server/reminders";
import { addJobPhotos, sendJobPhotos, type PhotoChannel } from "@/server/job-photos";

function refresh(rentalId?: string | null) {
  revalidatePath("/schedule");
  if (rentalId) revalidatePath(`/rentals/${rentalId}`);
}

export async function scheduleJobAction(rentalId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = scheduleSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let warning: string | null = null;
  const failed = await runAction(async () => {
    warning = (await scheduleJob(session, rentalId, parsed.data)).warning;
  }, values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: warning ? `Trip scheduled. ${warning}` : "Trip scheduled." };
}

export async function rescheduleAction(jobId: string, rentalId: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = rescheduleSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let warning: string | null = null;
  const failed = await runAction(async () => {
    warning = await rescheduleJob(session, jobId, parsed.data);
  }, values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: warning ? `Trip updated. ${warning}` : "Trip updated." };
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
  let firstTap = false;
  const failed = await runAction(async () => {
    ({ rentalId, firstTap } = await markOnMyWay(session, jobId));
  });
  if (failed) return failed;
  // Tell the customer (only on the first tap). A failed email never undoes the tap.
  const sent = firstTap ? await sendOnMyWay(session, jobId) : null;
  refresh(rentalId);
  return { message: sent === "sent" ? "On the way – customer emailed." : "Marked on the way." };
}

export async function insideCheckAction(jobId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = insideCheckSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let rentalId: string | null = null;
  const failed = await runAction(async () => {
    rentalId = await recordInsideCheck(session, jobId, parsed.data);
  }, values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Inside check saved." };
}

export async function completeJobAction(jobId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = completeSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let rentalId: string | null = null;
  const failed = await runAction(async () => {
    rentalId = await completeJob(session, jobId, parsed.data, formData.getAll("photo"));
  }, values);
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Trip completed." };
}

export async function addJobPhotosAction(jobId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  let rentalId: string | null = null;
  const failed = await runAction(async () => {
    rentalId = await addJobPhotos(session, jobId, formData.getAll("photo"));
  });
  if (failed) return failed;
  refresh(rentalId);
  return { message: "Photos added." };
}

export async function sendJobPhotosAction(jobId: string, channel: PhotoChannel): Promise<ActionState> {
  const session = await requireSession();
  let sent = { recipient: "", count: 0, total: 0 };
  const failed = await runAction(async () => {
    sent = await sendJobPhotos(session, jobId, channel);
  });
  refresh();
  if (failed) return failed;
  const left = sent.total - sent.count;
  const n = left > 0 ? `${sent.count} of ${sent.total} photos` : `${sent.count} photo${sent.count === 1 ? "" : "s"}`;
  return { message: channel === "EMAIL" ? `Emailed ${n} to ${sent.recipient}.` : `Texted ${n} to ${sent.recipient}.${left > 0 ? " The rest didn't fit in one text; email sends them all." : ""}` };
}

export async function setDayHoursAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = dayHoursSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => setDayHours(session, parsed.data, canManageSettings(session)), values);
  if (failed) return failed;
  refresh();
  return { message: parsed.data.mode === "usual" ? "Back to the usual hours." : "Hours for this day saved." };
}

export async function sendDayBeforeAction(dateIso: string): Promise<ActionState> {
  const session = await requireSession();
  let summary: Record<string, number> = {};
  const failed = await runAction(async () => {
    summary = await sendDayBeforeNow(session, dateIso);
  });
  if (failed) return failed;
  refresh();
  const sent = summary.sent ?? 0;
  const skipped = (summary.skipped ?? 0) + (summary.failed ?? 0);
  return { message: `${sent} reminder${sent === 1 ? "" : "s"} sent${summary["already-sent"] ? `, ${summary["already-sent"]} already sent` : ""}${skipped ? `, ${skipped} not sent (see each trip)` : ""}.` };
}

