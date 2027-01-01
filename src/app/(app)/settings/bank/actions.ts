"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/session";
import { bankLinkToken, connectBank, connectDemoBank, disconnectBank, setAccountIncluded, syncBankNow } from "@/server/banking";
import type { ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

const done = (message: string): ActionState => {
  revalidatePath("/settings/bank");
  revalidatePath("/reports", "layout");
  return { message };
};
const arrived = (n: number | null) => (n ? `${n} transactions came in.` : "Connected. Your bank is still sending its history: press Update now in a few minutes.");

export async function linkTokenAction(connectionId: string | null): Promise<ActionState & { token?: string }> {
  const session = await requireSession();
  let token = "";
  const failed = await runAction(async () => {
    token = await bankLinkToken(session, connectionId);
  });
  return failed ?? { token };
}

export async function connectBankAction(publicToken: string): Promise<ActionState> {
  const session = await requireSession();
  let n: number | null = null;
  const failed = await runAction(async () => {
    n = await connectBank(session, publicToken);
  });
  return failed ?? done(arrived(n));
}

export async function connectDemoAction(): Promise<ActionState> {
  const session = await requireSession();
  let n: number | null = null;
  const failed = await runAction(async () => {
    n = await connectDemoBank(session);
  });
  return failed ?? done(arrived(n));
}

export async function syncBankAction(id: string): Promise<ActionState> {
  const session = await requireSession();
  let n = 0;
  const failed = await runAction(async () => {
    n = await syncBankNow(session, id);
  });
  if (failed) revalidatePath("/settings/bank");
  return failed ?? done(n ? `${n} new transaction${n === 1 ? "" : "s"}` : "Nothing new");
}

export async function disconnectBankAction(id: string): Promise<ActionState> {
  const session = await requireSession();
  return (await runAction(() => disconnectBank(session, id))) ?? done("Disconnected");
}

export async function includeAccountAction(accountId: string, included: boolean): Promise<ActionState> {
  const session = await requireSession();
  return (await runAction(() => setAccountIncluded(session, accountId, included))) ?? done("Saved");
}
