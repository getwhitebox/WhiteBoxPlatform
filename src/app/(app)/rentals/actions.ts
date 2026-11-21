"use server";
// Form actions for rentals.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";
import type { Session } from "@/lib/session";

export async function createRentalsAction(projectId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = newRentalSchema.safeParse({ ...values, containerIds: formData.getAll("containerIds") });
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => createRentals(session, projectId, parsed.data).then(() => {}), values);
  if (failed) return failed;
  redirect(`/sites/${projectId}`);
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
