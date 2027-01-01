"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { markRead, textCustomer, textInvoice, textSchema } from "@/server/texts";
import { formValues, validationFailed, type ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function textCustomerAction(customerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession();
  const values = formValues(formData);
  const parsed = textSchema.safeParse(values);
  if (!parsed.success) return validationFailed(parsed.error, values);
  const failed = await runAction(() => textCustomer(session, customerId, parsed.data.body), values);
  revalidatePath("/", "layout"); // conversation and the unread number on the menu
  return failed ?? { message: "Text sent." };
}

export async function markReadAction(messageId: string): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => markRead(session, messageId));
  revalidatePath("/", "layout");
  return failed ?? {};
}

export async function textInvoiceAction(invoiceId: string): Promise<ActionState> {
  const session = await requireSession();
  const failed = await runAction(() => textInvoice(session, invoiceId));
  revalidatePath(`/invoices/${invoiceId}`);
  return failed ?? { message: "Pay link texted." };
}
