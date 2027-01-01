import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { listCategories } from "@/server/customers";
import { getPlaces } from "@/server/places";
import { formatPhone, phoneDigits } from "@/lib/format";
import { aiIntakeConfigured, MAX_NOTES } from "@/server/intake";
import { canEditCustomers } from "@/server/permissions";
import { PageHeader } from "@/components/ui";
import { createCustomerAction, fillFromNotesAction } from "../actions";
import { NewCustomerFlow } from "./new-customer-flow";

export const metadata = { title: "Add customer" };

export default async function NewCustomerPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? "").trim().slice(0, 100);
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect("/customers");
  const [categories, places] = await Promise.all([listCategories(session), getPlaces(session)]);
  // What was searched for (or a texter's number) goes into the right box.
  const [first, ...rest] = q.split(/\s+/);
  const prefill: Record<string, string> = !q ? {} : q.includes("@") ? { email: q } : phoneDigits(q).length >= 7 ? { phone: formatPhone(q) } : { firstName: first, lastName: rest.join(" ") };

  return (
    <div>
      <PageHeader title="Add customer" back={{ href: "/customers", label: "Customers" }} />
      <NewCustomerFlow
        createAction={createCustomerAction}
        fillAction={fillFromNotesAction}
        categories={categories}
        places={places}
        prefill={prefill}
        aiReady={aiIntakeConfigured()}
        maxNotes={MAX_NOTES}
      />
    </div>
  );
}
