import { requireSession } from "@/lib/session";
import { pdfResponse } from "@/lib/pdf-response";
import { getSignedPdf } from "@/server/contracts";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  return pdfResponse(await getSignedPdf(session, (await ctx.params).id));
}
