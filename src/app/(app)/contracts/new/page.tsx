// New contract for a customer: choose wording and job site, check, create.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { canEditCustomers } from "@/server/permissions";
import { draftContract, getNewContractOptions, listTemplates } from "@/server/contracts";
import { Card, PageHeader } from "@/components/ui";
import { createContractAction } from "../actions";
import { ChooseForm, NewContractForm } from "../contract-forms";

export const metadata = { title: "New contract" };

export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ customer?: string; template?: string; site?: string }> }) {
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect("/");
  const { customer: customerId = "", template, site } = await searchParams;
  const customer = await getNewContractOptions(session, customerId);
  if (!customer) notFound();
  const templates = await listTemplates(session);
  const templateId = templates.find((t) => t.id === template)?.id ?? templates[0]?.id;
  // First visit: assume the newest job site. "No job site" arrives as an empty value.
  const siteId = site === undefined ? (customer.projects[0]?.id ?? "") : (customer.projects.find((p) => p.id === site)?.id ?? "");
  const draft = templateId ? await draftContract(session, customer.id, templateId, siteId || null) : null;

  return (
    <div className="space-y-4">
      <PageHeader title="New contract" subtitle={`For ${customer.displayName}`} back={{ href: `/customers/${customer.id}`, label: customer.displayName }} />
      {!draft ? (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Add your contract wording first, in <Link href="/settings/contracts" className="underline">Settings → Contract wording</Link>.
          </p>
        </Card>
      ) : (
        <>
          {(templates.length > 1 || customer.projects.length > 1) && (
            <Card>
              <ChooseForm customer={customer.id} templates={templates} sites={customer.projects} template={templateId!} site={siteId} />
            </Card>
          )}
          <Card>
            <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">Check the details and change anything special for this customer. Once you create the contract, its wording can&apos;t be changed.</p>
            <NewContractForm key={`${templateId}-${siteId}`} action={createContractAction.bind(null, customer.id)} projectId={siteId} initial={draft} />
          </Card>
        </>
      )}
    </div>
  );
}
