"use server";
// Form actions for containers.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import {
  addContainer,
  addIssuePhotos,
  moveToYard,
  moveYardSchema,
  addContainerNote,
  changeStatus,
  completeMaintenance,
  completeMaintenanceSchema,
  detailsSchema,
  inspectionSchema,
  issueSchema,
  newContainerSchema,
  noteSchema,
  recordInspection,
  reportIssue,
  resolveIssue,
  resolveSchema,
  startMaintenance,
  startMaintenanceSchema,
  statusChangeSchema,
  updateDetails,
} from "@/server/containers";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

const page = (id: string) => `/containers/${id}`;

export async function addContainerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = newContainerSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  let id = "";
  const failed = await runAction(async () => {
    id = (await addContainer(session, parsed.data)).id;
  }, values);
  if (failed) return failed;
  redirect(page(id));
}

export async function updateDetailsAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = detailsSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => updateDetails(session, id, parsed.data), values);
  if (failed) return failed;
  redirect(page(id));
}

export async function changeStatusAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = statusChangeSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => changeStatus(session, id, parsed.data), values);
  if (failed) return failed;
  revalidatePath(page(id));
  return { message: "Status updated." };
}

export async function reportIssueAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = issueSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(
    () => reportIssue(session, id, parsed.data, formData.getAll("photo")).then(() => {}),
    values,
  );
  if (failed) return failed;
  redirect(page(id));
}

export async function resolveIssueAction(
  issueId: string,
  containerId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = resolveSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => resolveIssue(session, issueId, parsed.data).then(() => {}), values);
  if (failed) return failed;
  revalidatePath(page(containerId));
  return { message: "Issue closed." };
}

export async function inspectionAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = inspectionSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => recordInspection(session, id, parsed.data), values);
  if (failed) return failed;
  revalidatePath(page(id));
  return { message: "Inspection recorded." };
}

export async function containerNoteAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = noteSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => addContainerNote(session, id, parsed.data.note), values);
  if (failed) return failed;
  revalidatePath(page(id));
  return { message: "Note added." };
}

export async function startMaintenanceAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = startMaintenanceSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => startMaintenance(session, id, parsed.data), values);
  if (failed) return failed;
  revalidatePath(page(id));
  return { message: "Maintenance started." };
}

export async function completeMaintenanceAction(
  recordId: string,
  containerId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = completeMaintenanceSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => completeMaintenance(session, recordId, parsed.data).then(() => {}), values);
  if (failed) return failed;
  revalidatePath(page(containerId));
  return { message: "Maintenance completed." };
}

export async function addIssuePhotosAction(
  issueId: string,
  containerId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => addIssuePhotos(session, issueId, formData.getAll("photo")).then(() => {}));
  if (failed) return failed;
  revalidatePath(page(containerId));
  return { message: "Photos added." };
}

export async function moveToYardAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = moveYardSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => moveToYard(session, id, parsed.data), values);
  if (failed) return failed;
  revalidatePath(page(id));
  return { message: "Moved." };
}
