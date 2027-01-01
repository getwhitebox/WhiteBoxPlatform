import { pdfResponse } from "@/lib/pdf-response";
import { getPublicSignedPdf } from "@/server/public-contracts";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  return pdfResponse(await getPublicSignedPdf((await ctx.params).token));
}
