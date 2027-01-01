import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getContainer, getContainerFormOptions } from "@/server/containers";
import { canEditContainers } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { updateDetailsAction } from "../../actions";
import { DetailsForm } from "../../container-forms";

export const metadata = { title: "Edit container" };

export default async function EditContainerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  if (!canEditContainers(session)) redirect(`/containers/${id}`);
  const result = await getContainer(session, id);
  if (!result) notFound();
  const { types, yards } = await getContainerFormOptions(session);
  const c = result.container;

  return (
    <div>
      <PageHeader title={`Edit ${c.unitNumber}`} back={{ href: `/containers/${id}`, label: c.unitNumber }} />
      <DetailsForm
        action={updateDetailsAction.bind(null, id)}
        types={types}
        yards={yards}
        isNew={false}
        cancelHref={`/containers/${id}`}
        initial={{
          containerTypeId: c.containerTypeId,
          homeLocationId: c.homeLocationId,
          condition: c.condition,
          serialNumber: c.serialNumber,
          acquiredOn: c.acquiredOn ? c.acquiredOn.toISOString().slice(0, 10) : "",
          acquisitionCost: c.acquisitionCostCents !== null ? (c.acquisitionCostCents / 100).toFixed(2) : "",
          notes: c.notes,
        }}
      />
    </div>
  );
}
