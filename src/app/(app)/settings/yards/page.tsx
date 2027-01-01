// Settings → Yards (admins only).
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { formatAddress } from "@/lib/format";
import { listYards } from "@/server/yards";
import { getPlaces } from "@/server/places";
import { canManageSettings } from "@/server/permissions";
import { Badge, btn, Card, PageHeader } from "@/components/ui";
import { ConfirmButton } from "@/components/inline-forms";
import { archiveYardAction, saveYardAction } from "./actions";
import { YardForm } from "./yard-form";

export const metadata = { title: "Yards" };

export default async function YardsPage() {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const [yards, places] = await Promise.all([listYards(session), getPlaces(session)]);

  return (
    <div className="space-y-4">
      <PageHeader title="Yards" subtitle="Where boxes are kept, stored full, and returned. Used for routes, storage and pickups." />
      {yards.map((y) => (
        <Card
          key={y.id}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {y.name}
              {y.archivedAt && <Badge>Retired</Badge>}
              <span className="text-sm font-normal text-zinc-600 dark:text-zinc-400">
                · {y._count.currentContainers} {y._count.currentContainers === 1 ? "box" : "boxes"} here now
              </span>
            </span>
          }
          actions={
            y.archivedAt ? (
              <ConfirmButton action={archiveYardAction.bind(null, y.id, false)} label="Bring back" className={btn.secondary} />
            ) : (
              <ConfirmButton
                action={archiveYardAction.bind(null, y.id, true)}
                label="Retire"
                confirm={`Retire ${y.name}? It will no longer be offered for storage or pickups. History is kept.`}
                className={btn.secondary}
              />
            )
          }
        >
          {y.archivedAt ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {formatAddress({ line1: y.addressLine1, city: y.city, state: y.state, postalCode: y.postalCode })}
            </p>
          ) : (
            <YardForm
              action={saveYardAction.bind(null, y.id)}
              submitLabel="Save"
              places={places}
              initial={{
                name: y.name,
                type: y.type,
                addressLine1: y.addressLine1 ?? "",
                addressLine2: y.addressLine2 ?? "",
                city: y.city ?? "",
                state: y.state ?? "",
                postalCode: y.postalCode ?? "",
                notes: y.notes ?? "",
              }}
            />
          )}
        </Card>
      ))}
      <Card title="Add a yard">
        <YardForm action={saveYardAction.bind(null, null)} submitLabel="Add yard" places={places} initial={{}} />
      </Card>
    </div>
  );
}
