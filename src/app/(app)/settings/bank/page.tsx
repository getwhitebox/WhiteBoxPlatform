// Settings → Bank (owners and admins only): connect a bank, read-only.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatDateTime, formatMoney } from "@/lib/format";
import { listBanks } from "@/server/banking";
import { canManageSettings } from "@/server/permissions";
import { Badge, btn, Card, PageHeader } from "@/components/ui";
import { ActionButton } from "../../invoices/invoice-forms";
import { connectDemoAction, disconnectBankAction, includeAccountAction, syncBankAction } from "./actions";
import { ConnectBank } from "./connect-bank";

export const metadata = { title: "Bank" };

export default async function BankPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const { connections, ready, demo } = await listBanks(session);

  return (
    <div className="space-y-4">
      <PageHeader title="Bank" subtitle="Bring in your bank transactions to see cash flow and profit. New ones arrive once a day." />

      {connections.map((c) => (
        <Card key={c.id} title={c.institutionName} actions={c.status === "NEEDS_SIGN_IN" ? <Badge tone="amber">Sign in again</Badge> : <Badge tone="green">Connected</Badge>}>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{c.lastSyncedAt ? `Last updated ${formatDateTime(c.lastSyncedAt, session.company.timeZone)}` : "Not updated yet"}</p>
          {c.lastProblem && <p className="mt-1 text-sm font-medium text-amber-900">{c.lastProblem}</p>}
          <ul className="my-3 divide-y divide-zinc-200 dark:divide-zinc-800">
            {c.accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                    {a.name} {a.mask && <span className="text-zinc-600 dark:text-zinc-400">ending {a.mask}</span>}
                  </p>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {a.balanceCents !== null && `${formatMoney(a.balanceCents)} ${a.type === "credit" || a.type === "loan" ? "owed" : "balance"} · `}
                    {a.included ? "Counted in reports" : "Not counted in reports"}
                  </p>
                </div>
                <ActionButton action={includeAccountAction.bind(null, a.id, !a.included)} label={a.included ? "Don't count" : "Count it"} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-start gap-2">
            {c.status === "NEEDS_SIGN_IN" ? <ConnectBank connectionId={c.id} label="Sign in again" /> : <ActionButton action={syncBankAction.bind(null, c.id)} label="Update now" busyLabel="Updating…" />}
            <Link href="/reports/transactions" className={btn.secondary}>See transactions</Link>
            <ActionButton
              action={disconnectBankAction.bind(null, c.id)}
              label="Disconnect"
              className={btn.danger}
              confirm={c.provider === "demo" ? "Remove the made-up bank? Its practice transactions stop counting." : `Disconnect ${c.institutionName}? No new transactions will come in. The ones already here stay.`}
            />
          </div>
        </Card>
      ))}

      <Card title={connections.length ? "Add another bank or card" : "Connect your bank"}>
        <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-zinc-700 dark:text-zinc-300">
          <li>You sign in to your bank in a window from Plaid, a bank connection service. This app never sees your password.</li>
          <li>It can only read transactions and balances. It can&apos;t move money.</li>
          <li>Only owners and admins can see any of this.</li>
        </ul>
        {ready ? (
          <ConnectBank label="Connect a bank" />
        ) : (
          <p className="rounded-xl bg-brand-soft px-4 py-3 text-sm text-brand-dark">Real banks aren&apos;t set up yet: a Plaid account is needed first.</p>
        )}
        {demo && (
          <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">Just looking? Try it with four months of practice transactions. This is only on the test site.</p>
            <ActionButton action={connectDemoAction} label="Use a made-up bank" busyLabel="Connecting…" />
          </div>
        )}
      </Card>
    </div>
  );
}
