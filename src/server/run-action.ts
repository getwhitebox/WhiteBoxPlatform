// Turns expected problems (no permission, record not found…) into a message
// on the form instead of a crash page.
import "server-only";
import { PermissionError } from "@/server/permissions";
import type { ActionState } from "@/server/forms";

const SAFE_MESSAGES = [
  "not found",
  "doesn't belong",
  "still has boxes",
  "already exists",
  "already",
  "on a rental",
  "is retired",
  "photo",
  "no longer available",
  "only a",
  "only an",
  "choose the",
  "choose a tax area",
  "ai helper",
  "contract",
  "signing",
  "texting",
  "replied stop",
  "agreed to get texts",
  "text number",
  "the text couldn't",
  "phone number",
  "few more details",
  "notes are too long",
  "job site is closed",
  "no new address",
  "doesn't fit",
  "already has a trip",
  "still has",
  "at least one yard",
  "customer's site",
  "already at that yard",
  "trip not found",
  "can't be completed",
  "isn't linked",
  "can't be changed",
  "no email address",
  "no phone number",
  "us number",
  "no customer to send",
  "isn't set up",
  "couldn't be sent",
  "is void",
  "add at least one",
  "online payment",
  "nothing is due",
  "payment service",
  "only an open invoice",
  "choose a higher",
  "bank",
  "category not found",
];

export async function runAction(
  work: () => Promise<void>,
  values?: Record<string, string>,
): Promise<ActionState | undefined> {
  try {
    await work();
    return undefined;
  } catch (e) {
    if (e instanceof PermissionError) return { error: e.message, values };
    const message = e instanceof Error ? e.message : String(e);
    if (SAFE_MESSAGES.some((s) => message.toLowerCase().includes(s))) return { error: message, values };
    if (/unique constraint/i.test(message)) return { error: "That already exists.", values };
    console.error("Action failed:", e);
    return { error: "Something went wrong saving this. Please try again.", values };
  }
}
