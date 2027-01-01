// Text conversations with customers, newest first.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDateTime, formatPhone } from "@/lib/format";
import { canEditCustomers } from "@/server/permissions";
import { listConversations, textingSetup } from "@/server/texts";
import { Avatar } from "@/components/avatar";
import { Badge, btn, Card, EmptyState, PageHeader } from "@/components/ui";
import { ConfirmButton } from "@/components/inline-forms";
import { markReadAction } from "./actions";

export const metadata = { title: "Texts" };

export default async function TextsPage() {
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect("/");
  const missing = await textingSetup(session);
  const conversations = await listConversations(session);

  return (
    <div className="space-y-4">
      <PageHeader title="Texts" subtitle="Customers' replies arrive here. Open a customer to answer." />
      {missing && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{missing}</p>}
      <Card>
        {conversations.length === 0 ? (
          <EmptyState>No texts yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {conversations.map((c) => (
              <li key={c.phone} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <Avatar name={c.customer?.displayName ?? "?"} />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                    {c.customer ? (
                      <Link href={`/customers/${c.customer.id}#texts`} className="hover:underline">
                        {c.customer.displayName}
                      </Link>
                    ) : (
                      <>
                        {formatPhone(c.phone)} <Badge>Not a customer yet</Badge>
                      </>
                    )}
                    {c.unread > 0 && <Badge tone="blue">{c.unread} new</Badge>}
                  </p>
                  <p className={`text-sm break-words ${c.unread > 0 ? "font-semibold text-zinc-900" : "text-zinc-600"} dark:text-zinc-400`}>
                    {c.direction === "OUT" && "You: "}
                    {c.body || "(picture)"}
                  </p>
                </div>
                <span className="text-xs text-zinc-600 dark:text-zinc-400">{formatDateTime(c.createdAt, session.company.timeZone)}</span>
                {!c.customer && (
                  <Link href={`/customers/new?q=${encodeURIComponent(c.phone)}`} className={btn.secondary}>
                    Add customer
                  </Link>
                )}
                {c.unread > 0 && <ConfirmButton action={markReadAction.bind(null, c.id)} label="Mark read" className={btn.secondary} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
