import Link from "next/link";
import { formatDayIn } from "@/lib/format";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/ui";
import type { listContracts } from "@/server/contracts";

type Row = Awaited<ReturnType<typeof listContracts>>[number];

export function ContractBadge({ c }: { c: { status: string; expiresAt: Date; sentTo: string | null } }) {
  if (c.status === "SIGNED") return <Badge tone="green">Signed</Badge>;
  if (c.status === "VOID") return <Badge>Void</Badge>;
  if (c.expiresAt < new Date()) return <Badge tone="red">Link expired</Badge>;
  return <Badge tone="amber">{c.sentTo ? "Waiting for signature" : "Not sent yet"}</Badge>;
}

export function ContractList({ contracts, timeZone, showCustomer = false }: { contracts: Row[]; timeZone: string; showCustomer?: boolean }) {
  return (
    <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
      {contracts.map((c) => (
        <li key={c.id}>
          <Link href={`/contracts/${c.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:opacity-80">
            {showCustomer && <Avatar name={c.customer.displayName} />}
            <span className="min-w-0 flex-1 basis-48">
              <span className="block font-medium text-zinc-900 dark:text-zinc-100">{showCustomer ? c.customer.displayName : c.title}</span>
              <span className="block truncate text-sm text-zinc-600 dark:text-zinc-400">{[showCustomer ? c.title : null, c.project?.name].filter(Boolean).join(" · ")}</span>
            </span>
            <ContractBadge c={c} />
            <span className="text-sm text-zinc-600 dark:text-zinc-400">{c.signedAt ? `Signed ${formatDayIn(c.signedAt, timeZone)}` : `Made ${formatDayIn(c.createdAt, timeZone)}`}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
