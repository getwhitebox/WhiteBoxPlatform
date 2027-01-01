// Settings → Billing (admins only).
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getBillingSettings } from "@/server/invoices";
import { canManageSettings } from "@/server/permissions";
import { Badge, Card, PageHeader } from "@/components/ui";
import { saveBillingSettingsAction } from "../../invoices/actions";
import { BillingSettingsForm } from "./billing-form";

export const metadata = { title: "Billing settings" };

export default async function BillingSettingsPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const { emailReady, provider, ...initial } = await getBillingSettings(session);

  return (
    <div className="space-y-4">
      <PageHeader title="Billing" subtitle="How invoices are created, numbered, taxed and paid." />
      <Card>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Online payments ({provider.name}):
          {provider.ready ? (
            provider.testMode ? <Badge tone="amber">Test mode – no real money</Badge> : <Badge tone="green">Live</Badge>
          ) : (
            <Badge tone="amber">Not connected yet</Badge>
          )}
          <span className="ml-2">Email:</span>
          {emailReady ? <Badge tone="green">Set up</Badge> : <Badge tone="amber">Not set up yet</Badge>}
        </p>
        {!provider.ready && (
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
            Until payments are connected, invoices still work: customers see the invoice and are asked to contact you to pay, and you can record
            checks, cash and Square payments yourself.
          </p>
        )}
      </Card>
      <BillingSettingsForm action={saveBillingSettingsAction} initial={initial} />
    </div>
  );
}
