"use server";
import { redirect } from "next/navigation";
import { startCheckout } from "@/server/public-invoices";

export type PayState = { error?: string };

/** "Pay now": send the customer to the payment provider's secure page. */
export async function payAction(token: string): Promise<PayState> {
  let url: string;
  try {
    url = await startCheckout(token);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const safe = /already|not available|nothing is due|on its way|not found|contact us/i.test(message);
    if (!safe) console.error("Couldn't start payment:", e);
    return { error: safe ? message : "Sorry, the payment page couldn't be opened. Please try again in a minute." };
  }
  redirect(url);
}
