import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getNewRentalOptions, todayIn } from "@/server/rentals";
import { canEditCustomers } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { createRentalsAction } from "../../../rentals/actions";
import { AddBoxesForm } from "../../../rentals/rental-forms";

export default async function AddBoxesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect(`/sites/${id}`);
  const options = await getNewRentalOptions(session, id);
  if (!options) notFound();
  const { site, containers } = options;

  return (
    <div>
      <PageHeader
        title="Add boxes"
        subtitle={`${site.customer.displayName} · ${site.name}`}
        back={{ href: `/sites/${id}`, label: site.name }}
      />
      <AddBoxesForm
        action={createRentalsAction.bind(null, id)}
        today={todayIn(session.company.timeZone)}
        cancelHref={`/sites/${id}`}
        placementDefault={site.placementInstructions ?? ""}
        doorDefault={site.doorFacing ?? ""}
        boxes={containers.map((c) => ({
          id: c.id,
          unitNumber: c.unitNumber,
          typeName: c.containerType.name,
          location: c.currentLocation?.name ?? null,
          issues: c.issues,
          defaults: {
            rate: c.containerType.defaultMonthlyRateCents,
            delivery: c.containerType.defaultDeliveryFeeCents,
            pickup: c.containerType.defaultPickupFeeCents,
          },
        }))}
      />
    </div>
  );
}
