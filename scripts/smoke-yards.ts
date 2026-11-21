// Smoke test for yards (DEV). Creates "TEST – Smoke Yard", then removes it.
// Run: npx tsx --conditions=react-server scripts/smoke-yards.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { listYards, saveYard, setYardArchived, yardSchema } from "../src/server/yards";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) process.exitCode = 1; };
async function refused(label: string, fn: () => Promise<unknown>, pattern: RegExp) {
  try { await fn(); ok(label, false); } catch (e) { ok(label, pattern.test((e as Error).message)); }
}

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;
  const stGeorge = await owner.location.findFirstOrThrow({ where: { companyId: company.id, name: "St George Yard" } });

  try {
    await saveYard(session, null, yardSchema.parse({ name: "TEST – Smoke Yard", type: "YARD", city: "Hurricane", state: "UT" }), true);
    let yards = await listYards(session);
    const test = yards.find((y) => y.name === "TEST – Smoke Yard");
    ok("adds a yard", Boolean(test));
    await refused("refuses a duplicate name", () => saveYard(session, null, yardSchema.parse({ name: "test – smoke yard", type: "YARD" }), true), /already exists/);
    await saveYard(session, test!.id, yardSchema.parse({ name: "TEST – Smoke Yard 2", type: "DEPOT", city: "Hurricane" }), true);
    yards = await listYards(session);
    ok("edits a yard", yards.some((y) => y.name === "TEST – Smoke Yard 2" && y.type === "DEPOT"));
    await refused("only admins can add yards", () => saveYard(session, null, yardSchema.parse({ name: "X", type: "YARD" }), false), /permission/);
    await refused("can't retire a yard with boxes in it", () => setYardArchived(session, stGeorge.id, true, true), /still has/);
    await setYardArchived(session, test!.id, true, true);
    ok("retires an empty yard", (await owner.location.findUniqueOrThrow({ where: { id: test!.id } })).archivedAt !== null);
  } finally {
    await owner.location.deleteMany({ where: { companyId: company.id, name: { startsWith: "TEST – Smoke Yard" } } });
  }
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => owner.$disconnect());
