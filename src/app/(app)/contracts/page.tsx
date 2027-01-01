import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { canEditCustomers } from "@/server/permissions";
import { listContracts } from "@/server/contracts";
import { btn, Card, EmptyState, PageHeader } from "@/components/ui";
import { ContractList } from "./contract-list";

export const metadata = { title: "Contracts" };

export default async function ContractsPage() {
  const session = await requireSession();
  if (!canEditCustomers(session)) redirect("/");
  const contracts = await listContracts(session);
  return (
    <div className="space-y-4">
      <PageHeader title="Contracts" subtitle="To make one, open the customer and choose “New contract”." />
      <Card>{contracts.length ? <ContractList contracts={contracts} timeZone={session.company.timeZone} showCustomer /> : <EmptyState action={<Link href="/customers" className={btn.secondary}>Go to customers</Link>}>No contracts yet. Open a customer and choose “New contract”.</EmptyState>}</Card>
    </div>
  );
}
