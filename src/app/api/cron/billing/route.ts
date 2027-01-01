// =============================================================================
// Daily automatic task: create invoices for rental periods starting soon, and
// (if a company turned it on) email new invoices to customers. Then fetch new
// bank transactions for companies that connected a bank.
//
// The hosting service calls this once a day (see render.yaml) with the secret
// CRON_SECRET. Anyone else gets "401 Unauthorized".
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { systemDb } from "@/lib/system-db";
import { runBilling } from "@/server/billing";
import { autoSendInvoices } from "@/server/invoices";
import { syncAllBanks } from "@/server/banking";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const todayIn = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = systemDb();
  const companies = await db.company.findMany({ where: { archivedAt: null }, select: { id: true, timeZone: true } });
  const results: Record<string, unknown>[] = [];
  for (const c of companies) {
    const today = todayIn(c.timeZone);
    try {
      // Each company's run is all-or-nothing.
      const billed = await db.$transaction((tx) => runBilling(tx, c.id, today), { timeout: 50000 });
      const emailed = await autoSendInvoices(db, c.id, today);
      results.push({ today, ...billed, ...emailed });
    } catch (e) {
      console.error("Billing run failed for a company:", e);
      results.push({ today, error: true });
    }
  }
  // New bank transactions (invoices above are already done if this fails).
  const banks = await syncAllBanks((work) => db.$transaction((tx) => work(tx), { timeout: 30000 })).catch((e) => {
    console.error("Bank updates failed:", e instanceof Error ? e.message : e);
    return { error: true };
  });
  // Counts only – no customer details in the response.
  return NextResponse.json({ ok: true, companies: companies.length, results, banks });
}
