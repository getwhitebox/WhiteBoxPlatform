// Settings → Reminders (admins only).
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getReminderSettings } from "@/server/reminders";
import { canManageSettings } from "@/server/permissions";
import { Badge, Card, PageHeader } from "@/components/ui";
import { saveReminderSettingsAction } from "./actions";
import { ReminderSettingsForm } from "./reminder-form";

export const metadata = { title: "Reminders" };

export default async function RemindersSettingsPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const s = await getReminderSettings(session);

  return (
    <div className="space-y-4">
      <PageHeader title="Customer reminders" subtitle="Emails and texts customers receive about their deliveries and pickups." />
      <Card>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Email sending:
          {s.emailReady ? <Badge tone="green">Set up</Badge> : <Badge tone="amber">Not set up yet</Badge>}
          <span className="ml-2">Texting:</span>
          {s.textReady ? <Badge tone="green">Set up</Badge> : <Badge tone="amber">{s.textAccount ? "Enter your text number below" : "Not set up yet"}</Badge>}
        </p>
        {!s.emailReady && (
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Until it&apos;s set up, reminders are recorded on each trip as “not sent” with the reason, so nothing is lost.
          </p>
        )}
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          Customers with reminders turned off are skipped. Texts only go to customers marked “agreed to get texts” on their page.
        </p>
      </Card>
      <ReminderSettingsForm action={saveReminderSettingsAction} initial={s} />
    </div>
  );
}
