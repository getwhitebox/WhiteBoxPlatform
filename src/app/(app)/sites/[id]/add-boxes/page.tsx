import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { getNewRentalOptions, todayIn } from "@/server/rentals";
import { getComingDays } from "@/server/jobs";
import { canEditCustomers } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { createRentalsAction } from "../../../rentals/actions";
import { AddBoxesForm } from "../../../rentals/rental-forms";

export const metadata = { title: "Add boxes" };

export default async function AddBoxesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect(`/sites/${id}`);
  const [options, coming] = await Promise.all([getNewRentalOptions(session, id), getComingDays(session)]);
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
        days={coming.days}
        nextWorkDay={coming.nextWorkDay}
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
