// Smoke test for Phase 5 container logic against the DEV database.
// Run: npx tsx --conditions=react-server scripts/smoke-containers.ts
// Uses a separate test box (ZZ999) and retires it at the end, so the real
// WB fleet's history is untouched. Its history stays (history is permanent).
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import {
  addContainer,
  changeStatus,
  completeMaintenance,
  getAttentionCounts,
  getContainer,
  issueSchema,
  listContainers,
  newContainerSchema,
  recordInspection,
  reportIssue,
  resolveIssue,
  startMaintenance,
} from "../src/server/containers";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) process.exitCode = 1;
};
async function refused(label: string, fn: () => Promise<unknown>, pattern: RegExp) {
  try {
    await fn();
    ok(label, false);
  } catch (e) {
    ok(label, pattern.test((e as Error).message));
  }
}

async function main() {
  const runStart = new Date();
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const type = await owner.containerType.findFirstOrThrow({ where: { companyId: company.id } });
  const yard = await owner.location.findFirstOrThrow({ where: { companyId: company.id } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;

  let test = await owner.container.findFirst({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  if (!test) {
    test = await addContainer(session, newContainerSchema.parse({
      unitNumber: "zz999", containerTypeId: type.id, homeLocationId: yard.id, condition: "GOOD", acquisitionCost: "$3,250.00",
    }));
    ok("adds container (unit number uppercased, cost in cents)", test.unitNumber === "ZZ999" && test.acquisitionCostCents === 325000);
  } else if (test.status === "RETIRED") {
    await changeStatus(session, test.id, { toStatus: "AVAILABLE", note: "Smoke test re-run" });
  }
  await refused("rejects duplicate unit number", () => addContainer(session, newContainerSchema.parse({
    unitNumber: "ZZ999", containerTypeId: type.id, condition: "GOOD",
  })), /already exists/);

  const before = await getAttentionCounts(session);
  const issue = await reportIssue(session, test.id, issueSchema.parse({
    type: "STAIN", severity: "OUT_OF_SERVICE", surface: "FLOOR", zone: "DOOR_END", side: "LEFT",
    approxSize: "about 12 x 18 inches", description: "Smoke test oil stain",
  }));
  let c = await owner.container.findUniqueOrThrow({ where: { id: test.id } });
  ok("out-of-service issue takes available box to Maintenance", c.status === "MAINTENANCE");
  const after = await getAttentionCounts(session);
  ok("dashboard counts the open issue", after.openIssues === before.openIssues + 1);
  const flagged = await listContainers(session, { attention: true });
  ok("'needs attention' filter shows the box", flagged.some((x) => x.id === test!.id));

  await resolveIssue(session, issue.id, { outcome: "RESOLVED", note: "Pressure washed" });
  await refused("can't resolve the same issue twice", () => resolveIssue(session, issue.id, { outcome: "ACCEPTED", note: null }), /already resolved/);

  await changeStatus(session, test.id, { toStatus: "AVAILABLE", note: "Cleaned" });
  await recordInspection(session, test.id, { cleanliness: "NEEDS_SWEEP", note: "After cleaning" });

  await startMaintenance(session, test.id, { description: "Replace door seal", vendor: "In house" });
  c = await owner.container.findUniqueOrThrow({ where: { id: test.id } });
  ok("starting maintenance sets Maintenance", c.status === "MAINTENANCE");
  const rec = await owner.maintenanceRecord.findFirstOrThrow({ where: { containerId: test.id, status: "OPEN" } });
  await completeMaintenance(session, rec.id, { cost: 4500, note: "Done" });
  c = await owner.container.findUniqueOrThrow({ where: { id: test.id } });
  ok("completing maintenance returns box to Available", c.status === "AVAILABLE");

  // Rental statuses can't be set by hand (simulate a box on rent).
  await owner.container.update({ where: { id: test.id }, data: { status: "ON_RENT" } });
  await refused("can't hand-change status of a box on rental", () => changeStatus(session, test!.id, { toStatus: "AVAILABLE", note: "x" }), /on a rental/);
  await refused("can't start maintenance on a box on rental", () => startMaintenance(session, test!.id, { description: "x", vendor: null }), /on a rental/);
  await owner.container.update({ where: { id: test.id }, data: { status: "AVAILABLE" } });

  const detail = await getContainer(session, test.id);
  const types = new Set(detail!.events.map((e) => e.type));
  ok("history has every step", ["DAMAGE_REPORTED", "ISSUE_RESOLVED", "STATUS_CHANGED", "INSPECTED", "MAINTENANCE_STARTED", "MAINTENANCE_COMPLETED"].every((t) => types.has(t as never)));
  ok("issue remembers where on the box", detail!.issues[0].zone === "DOOR_END" && detail!.issues[0].side === "LEFT");

  await changeStatus(session, test.id, { toStatus: "RETIRED", note: "Smoke test finished" });
  // Only the test box was touched: every event this run recorded belongs to ZZ999.
  const stray = await owner.containerEvent.count({ where: { recordedAt: { gte: runStart }, container: { unitNumber: { not: "ZZ999" } } } });
  ok("only the test box was touched", stray === 0);
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => owner.$disconnect());
