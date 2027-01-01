import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getScheduleSettings } from "@/server/jobs";
import { canManageSettings } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { saveScheduleSettingsAction } from "./actions";
import { ScheduleSettingsForm } from "./settings-form";

export const metadata = { title: "Scheduling settings" };

export default async function SchedulingSettingsPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const settings = await getScheduleSettings(session);
  return (
    <div className="space-y-4">
      <PageHeader title="Scheduling" subtitle={`How ${session.company.name} plans deliveries and pickups.`} />
      <ScheduleSettingsForm action={saveScheduleSettingsAction} settings={settings} />
    </div>
  );
}
