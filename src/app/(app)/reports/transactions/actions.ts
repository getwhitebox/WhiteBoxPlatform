"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import { sortTransaction } from "@/server/banking";
import type { ActionState } from "@/server/forms";
import { runAction } from "@/server/run-action";

export async function sortTransactionAction(id: string, categoryId: string): Promise<ActionState> {
  const session = await requireSession();
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(categoryId).success) return { error: "Category not found." };
  let others = 0;
  const failed = await runAction(async () => {
    others = await sortTransaction(session, id, categoryId);
  });
  if (failed) return failed;
  revalidatePath("/reports", "layout");
  return { message: others ? `Saved, and ${others} more like it` : "Saved" };
}
