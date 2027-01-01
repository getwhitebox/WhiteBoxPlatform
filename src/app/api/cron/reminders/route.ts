// =============================================================================
// Daily automatic task: send day-before reminders for tomorrow's trips,
// for every company that has them turned on.
//
// The hosting service calls this once a day (see render.yaml) with the secret
// CRON_SECRET. Anyone else gets "401 Unauthorized".
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { systemDb } from "@/lib/system-db";
import { sendDayBeforeForCompany } from "@/server/reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function tomorrowIn(timeZone: string) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = systemDb();
  const companies = await db.company.findMany({
    where: { archivedAt: null, remindDayBefore: true },
    select: { id: true, timeZone: true },
  });

  const results: Record<string, unknown>[] = [];
  for (const c of companies) {
    const date = tomorrowIn(c.timeZone);
    try {
      results.push({ date, ...(await sendDayBeforeForCompany(db, c.id, date)) });
    } catch (e) {
      console.error("Day-before reminders failed for a company:", e);
      results.push({ date, error: true });
    }
  }
  // Counts only – no customer details in the response.
  return NextResponse.json({ ok: true, companies: companies.length, results });
}
