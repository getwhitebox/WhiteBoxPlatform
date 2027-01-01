// One customer: details, job sites, contacts and notes.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatAddress, formatDate, formatMoney } from "@/lib/format";
import { canBill, listInvoicesFor } from "@/server/invoices";
import { todayIn } from "@/server/rentals";
import { InvoiceBadge } from "../../invoices/invoice-badge";
import { getCustomer } from "@/server/customers";
import { JOB_SITE_STATUS_LABELS } from "@/server/job-sites";
import { canEditCustomers } from "@/server/permissions";
import { getCustomerTexts } from "@/server/texts";
import { TextThread } from "@/components/text-thread";
import { listContracts } from "@/server/contracts";
import { ContractList } from "../../contracts/contract-list";
import { markReadAction, textCustomerAction } from "../../texts/actions";
import { Avatar } from "@/components/avatar";
import { Icon, type IconName } from "@/components/icon";
import { Badge, btn, Card, Details, EmptyState, PageHeader } from "@/components/ui";
import { ConfirmButton, ContactForm, NoteForm } from "@/components/inline-forms";
import { NotesTimeline } from "@/components/notes-timeline";
import {
  addContactAction,
  addCustomerNoteAction,
  archiveContactAction,
  archiveCustomerAction,
} from "../actions";

const SITE_TONE = { QUOTE: "amber", ACTIVE: "green", COMPLETED: "gray", CANCELLED: "gray" } as const;

export const metadata = { title: "Customer" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const result = await getCustomer(session, id);
  if (!result) notFound();
  const { customer, notes } = result;
  const canEdit = canEditCustomers(session);
  const billing = canBill(session);
  const invoices = billing ? await listInvoicesFor(session, { customerId: id }) : [];
  const contracts = canEdit ? await listContracts(session, id) : [];
  const texts = await getCustomerTexts(session, customer);
  const owed = invoices.filter((i) => i.status === "OPEN").reduce((s, i) => s + i.totalCents - i.paidCents, 0);
  const today = todayIn(session.company.timeZone);
  const person = [customer.firstName, customer.lastName].filter(Boolean).join(" ");
  const address = formatAddress({
    line1: customer.addressLine1,
    line2: customer.addressLine2,
    city: customer.city,
    state: customer.state,
    postalCode: customer.postalCode,
  });

  // Round shortcuts, like on a phone's contact card.
  const quick: { label: string; icon: IconName; href: string }[] = [];
  if (customer.phone) quick.push({ label: "Call", icon: "phone", href: `tel:${customer.phone}` });
  if (texts && customer.phone) quick.push({ label: "Text", icon: "chat", href: "#texts" });
  if (customer.email) quick.push({ label: "Email", icon: "mail", href: `mailto:${customer.email}` });
  if (customer.addressLine1) quick.push({ label: "Map", icon: "pin", href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` });

  return (
    <div className="space-y-4">
      <PageHeader
        back={{ href: "/customers", label: "Customers" }}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={customer.displayName} size="lg" />
            <span className="min-w-0 break-words">{customer.displayName}</span>
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {customer.category && <Badge>{customer.category.name}</Badge>}
            {customer.businessName && person && <span>{person}</span>}
            {customer.archivedAt && <Badge tone="red">Archived</Badge>}
          </span>
        }
        actions={
          canEdit && (
            <>
              <Link href={`/customers/${id}/edit`} className={btn.secondary}>
                Edit
              </Link>
              {customer.archivedAt ? (
                <ConfirmButton
                  action={archiveCustomerAction.bind(null, id, false)}
                  label="Restore"
                  className={btn.secondary}
                />
              ) : (
                <ConfirmButton
                  action={archiveCustomerAction.bind(null, id, true)}
                  label="Archive"
                  confirm="Archive this customer? They'll be hidden from the list but nothing is deleted, and you can restore them any time."
                />
              )}
            </>
          )
        }
      />

      {quick.length > 0 && (
        <nav aria-label={`Contact ${customer.displayName}`} className="flex gap-2 sm:gap-4">
          {quick.map((a) => (
            <a key={a.label} href={a.href} {...(a.href.startsWith("https") ? { target: "_blank", rel: "noreferrer" } : {})} className="group flex min-w-0 flex-1 flex-col items-center gap-1 rounded-2xl py-1 text-sm font-semibold text-brand-dark sm:w-20 sm:flex-none">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand text-white group-hover:bg-brand-dark">
                <Icon name={a.icon} />
              </span>
              {a.label}
            </a>
          ))}
        </nav>
      )}

      <Card title="Contact details">
        <Details
          items={[
            ["Phone", customer.phone && <a href={`tel:${customer.phone}`} className="underline">{customer.phone}</a>],
            ["Email", customer.email && <a href={`mailto:${customer.email}`} className="underline">{customer.email}</a>],
            ["Address", address],
            ["Reminders", customer.remindersOff ? "Off – this customer doesn't get appointment reminders" : customer.email ? "On (by email)" : "No email address – reminders can't be sent"],
            ["Texts", customer.textsStoppedAt ? "Stopped – this customer replied STOP" : customer.textsOk ? "OK to text" : "No permission to text yet"],
            ["Notes", customer.notes && <span className="whitespace-pre-wrap">{customer.notes}</span>],
          ]}
        />
      </Card>

      <Card
        title={`Job sites (${customer.projects.length})`}
        actions={
          canEdit && !customer.archivedAt && (
            <Link href={`/customers/${id}/sites/new`} className={btn.primary}>
              + Add job site
            </Link>
          )
        }
      >
        {customer.projects.length === 0 ? (
          <EmptyState>No job sites yet. Add one when this customer books a box.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {customer.projects.map((p) => (
              <li key={p.id}>
                <Link href={`/sites/${p.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 hover:opacity-80">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">{p.name}</p>
                    <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">
                      {[p.siteAddressLine1, p.siteCity].filter(Boolean).join(", ") || "No address yet"}
                      {p.customerReference && ` · Ref ${p.customerReference}`}
                    </p>
                  </div>
                  <Badge tone={SITE_TONE[p.status]}>{JOB_SITE_STATUS_LABELS[p.status]}</Badge>
                  <span className="text-sm text-zinc-600 dark:text-zinc-400">
                    {p.rentals.length > 0 ? p.rentals.map((r) => r.container.unitNumber).join(", ") : "No boxes"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {texts && (
        <div id="texts">
          <Card title="Texts">
            <TextThread
              messages={texts.messages}
              unread={texts.unreadId !== null}
              blocker={customer.archivedAt ? "This customer is archived." : texts.blocker}
              timeZone={session.company.timeZone}
              sendAction={textCustomerAction.bind(null, id)}
              readAction={markReadAction.bind(null, texts.unreadId ?? "")}
            />
          </Card>
        </div>
      )}

      {canEdit && (
        <Card
          title="Contracts"
          actions={
            !customer.archivedAt && (
              <Link href={`/contracts/new?customer=${id}`} className={btn.secondary}>
                + New contract
              </Link>
            )
          }
        >
          {contracts.length ? <ContractList contracts={contracts} timeZone={session.company.timeZone} /> : <p className="text-sm text-zinc-600 dark:text-zinc-400">No contracts yet.</p>}
        </Card>
      )}

      {billing && (
        <Card
          title={`Invoices${owed > 0 ? ` · ${formatMoney(owed)} owed` : ""}`}
          actions={
            <Link href={`/invoices/new?customer=${id}`} className={btn.secondary}>
              + New invoice
            </Link>
          }
        >
          {invoices.length === 0 ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">No invoices yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {invoices.map((inv) => (
                <li key={inv.id}>
                  <Link href={`/invoices/${inv.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:opacity-80">
                    <span className="w-24 font-medium tabular-nums text-zinc-900 dark:text-zinc-100">{inv.number}</span>
                    <InvoiceBadge inv={inv} today={today} />
                    <span className="flex-1 text-sm text-zinc-600 dark:text-zinc-400">
                      {inv.status === "OPEN" ? `Due ${formatDate(inv.dueDate)}` : `Issued ${formatDate(inv.issueDate)}`}
                    </span>
                    <span className="text-sm tabular-nums text-zinc-700 dark:text-zinc-300">{formatMoney(inv.totalCents)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title={`Other contacts (${customer.contacts.length})`}>
        {customer.contacts.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Add people like an office manager or site foreman, especially for contractors.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {customer.contacts.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {c.name}
                    {c.title && <span className="font-normal text-zinc-600 dark:text-zinc-400"> · {c.title}</span>}
                  </p>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {[c.phone, c.email].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {canEdit && (
                  <form action={archiveContactAction.bind(null, c.id, id)}>
                    <button type="submit" className={btn.link}>
                      Remove
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && <ContactForm action={addContactAction.bind(null, id)} />}
      </Card>

      <Card title="Notes">
        <div className="space-y-4">
          {canEdit && <NoteForm action={addCustomerNoteAction.bind(null, id)} />}
          <NotesTimeline notes={notes} timeZone={session.company.timeZone} />
        </div>
      </Card>
    </div>
  );
}
