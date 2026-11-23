import { Badge } from "@/components/ui";

/** Open / Overdue / Payment clearing / Paid / Void, from an invoice's fields. */
export function InvoiceBadge({ inv, today }: {
  inv: { status: "OPEN" | "PAID" | "VOID"; dueDate: Date; paidCents: number; paymentPendingAt: Date | null };
  today: string;
}) {
  if (inv.status === "PAID") return <Badge tone="green">Paid</Badge>;
  if (inv.status === "VOID") return <Badge tone="gray">Void</Badge>;
  if (inv.paymentPendingAt) return <Badge tone="blue">Bank payment clearing</Badge>;
  if (inv.dueDate.toISOString().slice(0, 10) < today) return <Badge tone="red">Overdue</Badge>;
  if (inv.paidCents > 0) return <Badge tone="amber">Part paid</Badge>;
  return <Badge tone="amber">Open</Badge>;
}
