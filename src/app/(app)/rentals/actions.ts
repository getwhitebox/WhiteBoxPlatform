"use server";
// Form actions for rentals.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import {
  cancelReservation,
  createRentals,
  deliverFromStorage,
  endRental,
  markDelivered,
  moveSchema,
  moveToStorage,
  newRentalSchema,
  termsSchema,
  updateTerms,
  type MoveInput,
} from "@/server/rentals";
import { scheduleJob, scheduleSchema } from "@/server/jobs";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";
import type { Session } from "@/lib/session";

export async function createRentalsAction(projectId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = newRentalSchema.safeParse({ ...values, containerIds: formData.getAll("containerIds") });
  if (!parsed.success) return validationFailed(parsed.error, values);
  // "Put the delivery on the schedule": check the date and time before saving anything.
  const wantsTrip = values.scheduleDelivery === "on" && !parsed.data.alreadyDelivered;
  const trip = scheduleSchema.safeParse({ type: "DELIVERY", date: values.plannedStartDate, plannedTime: values.plannedTime });
  if (wantsTrip && !trip.success) {
    const f = z.flattenError(trip.error).fieldErrors;
    return { error: "Please fix the highlighted fields.", fieldErrors: { plannedStartDate: f.date, plannedTime: f.plannedTime }, values };
  }
  let ids: string[] = [];
  const failed = await runAction(async () => {
    ids = await createRentals(session, projectId, parsed.data);
  }, values);
  if (failed) return failed;
  // The boxes are reserved now. If a trip can't be made, the job site page still lists it as the next step.
  let booked = wantsTrip;
  if (wantsTrip && trip.success) for (const id of ids) if (await runAction(() => scheduleJob(session, id, trip.data).then(() => {}))) booked = false;
  revalidatePath("/schedule");
  redirect(`/sites/${projectId}?done=${booked ? "booked" : "reserved"}`);
}

const MOVES: Record<string, (s: Session, id: string, i: MoveInput) => Promise<void>> = {
  deliver: markDelivered,
  storage: moveToStorage,
  "from-storage": deliverFromStorage,
  pickup: endRental,
};

export async function moveAction(
  rentalId: string,
  kind: keyof typeof MOVES,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = moveSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => MOVES[kind](session, rentalId, parsed.data), values);
  if (failed) return failed;
  revalidatePath(`/rentals/${rentalId}`);
  return { message: "Saved." };
}

export async function cancelReservationAction(rentalId: string): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => cancelReservation(session, rentalId, null));
  if (failed) return failed;
  revalidatePath(`/rentals/${rentalId}`);
  return { message: "Reservation cancelled." };
}

export async function updateTermsAction(rentalId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = termsSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => updateTerms(session, rentalId, parsed.data), values);
  if (failed) return failed;
  revalidatePath(`/rentals/${rentalId}`);
  return { message: "Terms saved." };
}
