// Smoke test for working-hours time blocks and one-day changes (DEV).
// Run: npx tsx --conditions=react-server scripts/smoke-hours.ts
// Leaves the company's usual hours as they were.
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { checkBlocks, fitsInBlocks, formatBlocks } from "../src/lib/hours";
import { dayHoursSchema, getDayHours, getScheduleSettings, saveScheduleSettings, setDayHours, settingsSchema } from "../src/server/jobs";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) process.exitCode = 1; };

async function main() {
  // Pure checks
  ok("8–9 and 5–6 are valid blocks", checkBlocks([["08:00", "09:00"], ["17:00", "18:00"]]) === null);
  ok("overlapping blocks are rejected", checkBlocks([["08:00", "10:00"], ["09:30", "11:00"]]) !== null);
  ok("backwards block is rejected", checkBlocks([["10:00", "09:00"]]) !== null);
  ok("formats nicely", formatBlocks([["17:00", "18:00"], ["08:00", "09:00"]]) === "8:00 AM – 9:00 AM, 5:00 PM – 6:00 PM");
  ok("8:15 for 30 min fits 8–9", fitsInBlocks([["08:00", "09:00"]], "08:15", 30));
  ok("8:45 for 30 min doesn't fit 8–9", !fitsInBlocks([["08:00", "09:00"]], "08:45", 30));
  ok("12:00 doesn't fit 8–9 / 5–6", !fitsInBlocks([["08:00", "09:00"], ["17:00", "18:00"]], "12:00", 30));

  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const original = company.scheduleHours;

  try {
    // Usual week with two blocks on Monday
    const week = { "1": [["08:00", "09:00"], ["17:00", "18:00"]], "6": [["08:00", "12:00"]] };
    await saveScheduleSettings(session, settingsSchema.parse({ windowMinutes: "30", hours: JSON.stringify(week), DELIVERY: "60", TO_STORAGE: "60", FROM_STORAGE: "60", PICKUP: "60" }), true);
    const s = await getScheduleSettings(session);
    ok("saves several blocks for a weekday", s.hours["1"]?.length === 2 && !s.hours["2"]);
    ok("rejects overlapping weekly blocks", !settingsSchema.safeParse({ windowMinutes: "30", hours: JSON.stringify({ "1": [["08:00", "10:00"], ["09:00", "11:00"]] }), DELIVERY: "60", TO_STORAGE: "60", FROM_STORAGE: "60", PICKUP: "60" }).success);

    // A Monday uses the weekly blocks; a one-day change overrides it
    const monday = "2026-11-23";
    let day = await getDayHours(session, monday);
    ok("Monday uses usual blocks", formatBlocks(day.blocks) === "8:00 AM – 9:00 AM, 5:00 PM – 6:00 PM" && !day.changed);
    await setDayHours(session, dayHoursSchema.parse({ date: monday, mode: "custom", blocks: JSON.stringify([["10:00", "11:00"]]), note: "Smoke test" }), true);
    day = await getDayHours(session, monday);
    ok("one-day change applies", formatBlocks(day.blocks) === "10:00 AM – 11:00 AM" && day.changed);
    await setDayHours(session, dayHoursSchema.parse({ date: monday, mode: "closed" }), true);
    ok("can close a day", (await getDayHours(session, monday)).blocks.length === 0);
    await setDayHours(session, dayHoursSchema.parse({ date: monday, mode: "usual" }), true);
    ok("back to usual hours", !(await getDayHours(session, monday)).changed);
    try {
      await setDayHours(session, dayHoursSchema.parse({ date: monday, mode: "custom" }), false);
      ok("only admins can change day hours", false);
    } catch { ok("only admins can change day hours", true); }
  } finally {
    await owner.company.update({ where: { id: company.id }, data: { scheduleHours: original ?? {} } });
  }
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => owner.$disconnect());
