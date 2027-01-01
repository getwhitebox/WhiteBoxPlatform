import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getContainerFormOptions } from "@/server/containers";
import { canEditContainers } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { addContainerAction } from "../actions";
import { DetailsForm } from "../container-forms";

export const metadata = { title: "Add container" };

export default async function NewContainerPage() {
  const session = await requireSession();
  if (!canEditContainers(session)) redirect("/containers");
  const { types, yards, nextUnitNumber } = await getContainerFormOptions(session);

  return (
    <div>
      <PageHeader title="Add container" back={{ href: "/containers", label: "Containers" }} />
      <DetailsForm
        action={addContainerAction}
        types={types}
        yards={yards}
        isNew
        cancelHref="/containers"
        initial={{ unitNumber: nextUnitNumber, containerTypeId: types[0]?.id, homeLocationId: yards[0]?.id }}
      />
    </div>
  );
}
