// The text conversation on a customer's page.
import { formatDateTime } from "@/lib/format";
import { ConfirmButton, TextForm } from "@/components/inline-forms";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
type Message = { id: string; direction: "IN" | "OUT"; body: string; mediaCount: number; status: string; reason: string | null; createdAt: Date };

export function TextThread({ messages, unread, blocker, timeZone, sendAction, readAction }: {
  messages: Message[];
  unread: boolean;
  blocker: string | null;
  timeZone: string;
  sendAction: Action;
  readAction: Action;
}) {
  return (
    <div className="space-y-3">
      {messages.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">No texts yet.</p>
      ) : (
        <ul className="space-y-2">
          {messages.map((m) => (
            <li key={m.id} className={`flex flex-col ${m.direction === "OUT" ? "items-end" : "items-start"}`}>
              <p
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap ${
                  m.direction === "OUT" ? "rounded-br-md bg-brand text-white" : "rounded-bl-md bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                }`}
              >
                {m.body}
                {m.mediaCount > 0 && ` (${m.mediaCount} picture${m.mediaCount === 1 ? "" : "s"}${m.direction === "IN" ? " – view in Twilio" : ""})`}
              </p>
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                {formatDateTime(m.createdAt, timeZone)}
                {m.status === "DELIVERED" && " · Delivered"}
              </span>
              {m.status === "FAILED" && <span className="text-xs text-red-700 dark:text-red-300">Not sent: {m.reason}</span>}
            </li>
          ))}
        </ul>
      )}
      {unread && <ConfirmButton action={readAction} label="Mark read" className={btn.secondary} />}
      {blocker ? <p className="text-sm text-zinc-600 dark:text-zinc-400">{blocker}</p> : <TextForm action={sendAction} />}
    </div>
  );
}
