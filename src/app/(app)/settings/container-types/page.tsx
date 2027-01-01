// Settings → Container types & pricing (admins only).
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { listContainerTypes } from "@/server/rentals";
import { canManageSettings } from "@/server/permissions";
import { Card, PageHeader } from "@/components/ui";
import { saveContainerTypeAction } from "./actions";
import { ContainerTypeForm } from "./type-form";

const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

export const metadata = { title: "Container types" };

export default async function ContainerTypesPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const types = await listContainerTypes(session);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Container types & pricing"
        subtitle="Default prices are filled in when you add a box to a job site. You can still change them on each rental."
      />
      {types.map((t) => (
        <Card key={t.id} title={`${t.name} · ${t._count.containers} in service`}>
          <ContainerTypeForm
            action={saveContainerTypeAction.bind(null, t.id)}
            submitLabel="Save"
            initial={{
              name: t.name,
              lengthFt: String(Number(t.lengthFt)),
              widthFt: String(Number(t.widthFt)),
              heightFt: String(Number(t.heightFt)),
              monthlyRate: dollars(t.defaultMonthlyRateCents),
              deliveryFee: dollars(t.defaultDeliveryFeeCents),
              pickupFee: dollars(t.defaultPickupFeeCents),
              redeliveryFee: dollars(t.defaultRedeliveryFeeCents),
            }}
          />
        </Card>
      ))}
      <Card title="Add a container type">
        <ContainerTypeForm
          action={saveContainerTypeAction.bind(null, null)}
          submitLabel="Add type"
          initial={{ widthFt: "8", heightFt: "8" }}
        />
      </Card>
    </div>
  );
}
