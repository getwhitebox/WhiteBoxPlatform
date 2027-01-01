// Settings → Contract wording (admins only).
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { canManageSettings } from "@/server/permissions";
import { listTemplates } from "@/server/contracts";
import { ConfirmButton } from "@/components/inline-forms";
import { btn, Card, PageHeader } from "@/components/ui";
import { archiveTemplateAction, saveTemplateAction } from "../../contracts/actions";
import { TemplateForm } from "../../contracts/contract-forms";

const STARTER = `{{company_name}} and {{customer_name}} agree to the following.

# 1. Containers and location
Containers: {{boxes}}
Delivered to: {{site_address}}
Start date: {{start_date}}

# 2. Charges
- Rent: {{rent}}
- Delivery: {{delivery_fee}}
- Pickup: {{pickup_fee}}

# 3. Your terms
[Replace this line with your contract wording.]

I have read this section. [[initials]]

# Signature
[[signature]]

Name: [[name]]
Date: [[date]]`;

export const metadata = { title: "Contract wording" };

export default async function ContractWordingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const session = await requireSession();
  if (!canManageSettings(session)) redirect("/");
  const templates = await listTemplates(session);
  const adding = templates.length === 0 || (await searchParams).new !== undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Contract wording"
        subtitle="Changes here apply to new contracts only. Contracts you've already made keep the wording they had."
        actions={!adding && <Link href="/settings/contracts?new" className={btn.secondary}>+ Another contract</Link>}
      />
      {adding && (
        <Card title="New contract wording">
          <TemplateForm action={saveTemplateAction.bind(null, null)} initial={{ name: "Rental and storage agreement", body: STARTER }} />
        </Card>
      )}
      {!adding &&
        templates.map((t) => (
          <Card key={t.id} title={t.name} actions={<ConfirmButton action={archiveTemplateAction.bind(null, t.id)} label="Retire" confirm={`Retire "${t.name}"? Contracts already made aren't affected.`} />}>
            <TemplateForm action={saveTemplateAction.bind(null, t.id)} initial={t} />
          </Card>
        ))}
    </div>
  );
}
