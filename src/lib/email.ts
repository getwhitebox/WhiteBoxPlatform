// =============================================================================
// Sending email through Resend (https://resend.com), using its web API.
// Settings (secret, never in GitHub):
//   RESEND_API_KEY  – the sending key from Resend
//   EMAIL_FROM      – e.g. "White Box Mobile Storage <reminders@getwhitebox.com>"
// If they're missing, nothing is sent and the reminder is logged as "skipped".
// =============================================================================
import "server-only";

export type SendResult =
  | { status: "SENT"; id: string }
  | { status: "FAILED"; reason: string }
  | { status: "SKIPPED"; reason: string };

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(msg: {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string | null;
  fromName?: string | null;
  /** Files the email service downloads and attaches (e.g. short-lived photo links). */
  attachments?: ({ filename: string; url: string } | { filename: string; content: Uint8Array })[];
}): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { status: "SKIPPED", reason: "Email sending isn't set up yet." };

  // Show the brand name with the configured sending address.
  const address = from.match(/<([^>]+)>/)?.[1] ?? from;
  const fromHeader = msg.fromName ? `${msg.fromName.replace(/[<>"]/g, "")} <${address}>` : from;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: fromHeader,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
        ...(msg.attachments?.length ? { attachments: msg.attachments.map((a) => ("url" in a ? { filename: a.filename, path: a.url } : { filename: a.filename, content: Buffer.from(a.content).toString("base64") })) } : {}),
      }),
      signal: AbortSignal.timeout(msg.attachments?.length ? 30000 : 15000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) return { status: "FAILED", reason: body.message ?? `Email service error ${res.status}` };
    return { status: "SENT", id: body.id };
  } catch (e) {
    return { status: "FAILED", reason: e instanceof Error ? e.message : "Couldn't reach the email service." };
  }
}
