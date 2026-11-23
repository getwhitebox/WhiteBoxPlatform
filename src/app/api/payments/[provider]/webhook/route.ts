// =============================================================================
// Messages from the payment provider (e.g. "this bank payment cleared").
// Address to give the provider: https://<site>/api/payments/stripe/webhook
//
// Every message's signature is checked with the provider's webhook secret, so
// nobody else can mark an invoice paid. Only payments are recorded here.
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { systemDb } from "@/lib/system-db";
import { paymentProviderById } from "@/lib/payments";
import { applyOutcome } from "@/server/billing";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider: providerId } = await ctx.params;
  const provider = paymentProviderById(providerId);
  if (!provider) return NextResponse.json({ error: "Unknown provider" }, { status: 404 });

  const raw = await request.text();
  let outcome;
  try {
    outcome = await provider.parseWebhook(raw, request.headers);
  } catch (e) {
    console.error("Rejected payment webhook:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  if (!outcome) return NextResponse.json({ ok: true, ignored: true });

  try {
    const result = await systemDb().$transaction((tx) => applyOutcome(tx, provider.id, outcome));
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    console.error("Payment webhook failed:", e);
    // 500 makes the provider retry later.
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
