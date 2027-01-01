// =============================================================================
// Messages from Twilio:
//   /api/texts/incoming – a customer texted one of our numbers
//   /api/texts/status   – whether a text we sent was delivered
// Every message's signature is checked, so nobody else can post here.
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { textWebhookUrl, verifyTwilioSignature } from "@/lib/sms";
import { receiveText, updateTextStatus } from "@/server/texts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  if (kind !== "incoming" && kind !== "status") return NextResponse.json({ error: "Not found" }, { status: 404 });

  const fields = Object.fromEntries(new URLSearchParams(await request.text()));
  if (!verifyTwilioSignature(textWebhookUrl(kind), fields, request.headers.get("x-twilio-signature"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  }
  try {
    if (kind === "incoming") await receiveText(fields);
    else await updateTextStatus(fields);
  } catch (e) {
    console.error("Text webhook failed:", e);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
  // An empty answer: no automatic reply.
  return new NextResponse("<Response/>", { headers: { "content-type": "text/xml" } });
}
