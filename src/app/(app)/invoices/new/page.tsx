// New one-off invoice for a customer (cleaning, damage, other charges).
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { canBill, getInvoiceFormOptions } from "@/server/invoices";
import { todayIn } from "@/server/rentals";
import { Card, PageHeader } from "@/components/ui";
import { createInvoiceAction } from "../actions";
import { NewInvoiceForm } from "../invoice-forms";

export const metadata = { title: "New invoice" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ customer?: string; site?: string }> }) {
  const { customer = "", site } = await searchParams;
  const session = await requireSession();
  if (!canBill(session)) redirect("/");
  const options = await getInvoiceFormOptions(session, customer);
  if (!options) notFound();

  return (
    <div className="space-y-4">
      <PageHeader back={{ href: `/customers/${options.customer.id}`, label: options.customer.displayName }} title="New invoice" subtitle={options.customer.displayName} />
      <Card>
        <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
          For one-off charges like cleaning or damage. Rent, delivery, redelivery and pickup fees are invoiced automatically.
        </p>
        <NewInvoiceForm action={createInvoiceAction.bind(null, options.customer.id)} sites={options.sites} today={todayIn(session.company.timeZone)} defaultSiteId={site} />
      </Card>
    </div>
  );
}
