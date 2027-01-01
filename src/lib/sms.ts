// =============================================================================
// Sending text messages (SMS, or MMS with photos) through Twilio
// (https://www.twilio.com), using its web API.
// Settings (secret, never in GitHub):
//   TWILIO_ACCOUNT_SID  – starts with "AC", from the Twilio console
//   TWILIO_AUTH_TOKEN   – from the Twilio console
// The number texts come from is each company's own (Settings → Reminders).
// If they're missing, nothing is sent and the attempt is logged as "skipped".
// =============================================================================
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { appUrl } from "@/lib/app-url";
import type { SendResult } from "@/lib/email";

/** Account connected, whatever number is used (each company has its own: Company.textNumber). */
export function textAccountReady() {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
}

/** Curly quotes, long dashes etc. more than double a text's price, so use plain ones. */
export function plainText(s: string) {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u00A0\u202F]/g, " ");
}

/** The address Twilio must call; it signs this exact address. */
export const textWebhookUrl = (kind: "incoming" | "status") => `${appUrl()}/api/texts/${kind}`;

/**
 * Checks that a message really comes from Twilio: HMAC-SHA1, keyed with the
 * auth token, of the address followed by every field sorted by name.
 */
export function verifyTwilioSignature(url: string, fields: Record<string, string>, signature: string | null, token = process.env.TWILIO_AUTH_TOKEN) {
  if (!token || !signature) return false;
  const data = url + Object.keys(fields).sort().map((k) => k + fields[k]).join("");
  const expected = createHmac("sha1", token).update(data, "utf8").digest();
  const got = Buffer.from(signature, "base64");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** US phone number in the form texting services need (+1XXXXXXXXXX), or null. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** Twilio accepts at most 10 pictures per text. */
export const MAX_TEXT_PHOTOS = 10;

export async function sendText(msg: { to: string; body: string; mediaUrls?: string[]; from: string }): Promise<SendResult & { code?: number }> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return { status: "SKIPPED", reason: "Texting isn't set up yet." };

  const to = toE164(msg.to);
  if (!to) return { status: "SKIPPED", reason: "The phone number doesn't look like a US number." };

  const form = new URLSearchParams();
  form.set("To", to);
  form.set("From", msg.from);
  form.set("Body", plainText(msg.body));
  // Delivery news can only reach a public address, not this computer.
  if (appUrl().startsWith("https://")) form.set("StatusCallback", textWebhookUrl("status"));
  for (const url of (msg.mediaUrls ?? []).slice(0, MAX_TEXT_PHOTOS)) form.append("MediaUrl", url);

  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const body = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    if (!res.ok || !body.sid) return { status: "FAILED", reason: body.message ?? `Texting service error ${res.status}`, code: body.code };
    return { status: "SENT", id: body.sid };
  } catch (e) {
    return { status: "FAILED", reason: e instanceof Error ? e.message : "Couldn't reach the texting service." };
  }
}
