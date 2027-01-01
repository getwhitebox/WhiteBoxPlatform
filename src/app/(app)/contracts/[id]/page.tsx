// One contract: send it, see where it is, open the signed copy.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { signLink } from "@/lib/app-url";
import { checkMark } from "@/lib/contract-text";
import { formatDateTime, formatDayIn } from "@/lib/format";
import { canEditCustomers } from "@/server/permissions";
import { getContract, isExpired } from "@/server/contracts";
import { ContractDocument, MarkView } from "@/components/contract-document";
import { LocalLinkNote } from "@/components/local-link-note";
import { btn, Card, Details, PageHeader } from "@/components/ui";
import { CopyLinkButton } from "../../invoices/invoice-forms";
import { emailContractAction, voidContractAction } from "../actions";
import { SendContractForm, VoidContractForm } from "../contract-forms";
import { ContractBadge } from "../contract-list";

const EVENT = { CREATED: "Made by", EMAILED: "Signing link emailed to", VIEWED: "Opened by the customer", SIGNED: "Signed by", VOIDED: "Voided", COPY_EMAILED: "Signed copy emailed to" } as const;

export const metadata = { title: "Contract" };

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect("/");
  const c = await getContract(session, (await params).id);
  if (!c) notFound();
  const zone = session.company.timeZone;
  const signature = checkMark(c.signature);
  const initials = checkMark(c.initials);

  return (
    <div className="space-y-4">
      <PageHeader
        title={c.title}
        back={{ href: `/customers/${c.customer.id}`, label: c.customer.displayName }}
        subtitle={<ContractBadge c={c} />}
        actions={
          c.status === "SIGNED" && (
            <a href={`/contracts/${c.id}/pdf`} target="_blank" rel="noreferrer" className={btn.primary}>
              Open signed PDF
            </a>
          )
        }
      />
      {c.status === "SENT" && (
        <Card title="Get it signed">
          <LocalLinkNote>The emailed link only opens on this computer, not on a phone or for a customer. To try signing, use “Sign on this device”.</LocalLinkNote>
          <SendContractForm action={emailContractAction.bind(null, c.id)} defaultTo={c.sentTo ?? c.customer.email ?? ""} sentBefore={Boolean(c.sentTo)} />
          <div className="mt-4 space-y-2 text-sm text-zinc-600 dark:text-zinc-400">
            <p>{isExpired(c) ? "The link has expired. Emailing it again makes it work for another 30 days." : `The link works until ${formatDayIn(c.expiresAt, zone)}. You can also copy it, or open it here for the customer to sign in person:`}</p>
            {!isExpired(c) && (
              <div className="flex flex-wrap items-center gap-2">
                <CopyLinkButton url={signLink(c.signToken)} />
                <a href={`/sign/${c.signToken}`} target="_blank" rel="noreferrer" className={btn.secondary}>
                  Sign on this device
                </a>
              </div>
            )}
          </div>
        </Card>
      )}
      <Card title="Signing record">
        <Details
          items={[
            ["Job site", c.project && <Link href={`/sites/${c.project.id}`} className="underline">{c.project.name}</Link>],
            ["Signed by", c.signerName],
            ["Signed", c.signedAt && formatDateTime(c.signedAt, zone)],
            ["IP address", c.signerIp],
            ["Void reason", c.voidReason],
          ]}
        />
        <ul className="mt-4 space-y-1.5 border-t border-zinc-200 pt-3 text-sm text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
          {c.events.map((e) => (
            <li key={e.id}>
              <span className="text-zinc-600 dark:text-zinc-400">{formatDateTime(e.createdAt, zone)}</span> · {EVENT[e.type]} {e.type === "VIEWED" ? "" : e.detail}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Contract">
        <ContractDocument
          body={c.body}
          renderSign={
            c.status === "SIGNED"
              ? ({ kind }) => {
                  if (kind === "date") return <span className="px-1 text-blue-900 dark:text-sky-200">{formatDayIn(c.signedAt, zone)}</span>;
                  if (kind === "name") return <span className="px-1 text-blue-900 dark:text-sky-200">{c.signerName}</span>;
                  const mark = kind === "signature" ? signature : initials;
                  return mark && <span className="px-1"><MarkView mark={mark} height={kind === "signature" ? 48 : 28} label={kind === "signature" ? "Signature" : "Initials"} /></span>;
                }
              : undefined
          }
        />
      </Card>
      {c.status === "SENT" && (
        <Card title="Cancel this contract">
          <VoidContractForm action={voidContractAction.bind(null, c.id)} />
        </Card>
      )}
    </div>
  );
}
