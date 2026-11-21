// Smoke test for photo attachment rules (server side) against DEV.
// Run: npx tsx --conditions=react-server scripts/smoke-photos.ts
// Uses the retired test box ZZ999. No image files are uploaded here; the
// browser upload itself is covered by storage security tests + manual test.
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import type { Session } from "../src/lib/session";
import { addIssuePhotos, getContainer, issueSchema, parsePhotos, reportIssue, resolveIssue } from "../src/server/containers";

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const ok = (label: string, cond: boolean) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) process.exitCode = 1;
};
const throws = (label: string, fn: () => unknown) => {
  try { fn(); ok(label, false); } catch { ok(label, true); }
};

async function main() {
  const admin = await owner.user.findFirstOrThrow({ where: { isPlatformAdmin: true } });
  const company = await owner.company.findFirstOrThrow({ where: { slug: "white-box-mobile-storage" } });
  const box = await owner.container.findFirstOrThrow({ where: { companyId: company.id, unitNumber: "ZZ999" } });
  const session = {
    userId: admin.id, email: admin.email, fullName: admin.fullName, isPlatformAdmin: true,
    company: { id: company.id, name: company.name, organizationId: company.organizationId, organizationName: "", brandName: "", timeZone: company.timeZone },
    companies: [], roles: ["ORG_OWNER"],
  } as unknown as Session;

  const good = () => `${company.id}/${box.id}/${crypto.randomUUID()}.jpg|120000`;
  ok("accepts a valid photo", parsePhotos([good()], company.id, box.id).length === 1);
  throws("rejects another company's folder", () => parsePhotos([`${crypto.randomUUID()}/${box.id}/${crypto.randomUUID()}.jpg|1000`], company.id, box.id));
  throws("rejects another container's folder", () => parsePhotos([`${company.id}/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg|1000`], company.id, box.id));
  throws("rejects path tricks", () => parsePhotos([`${company.id}/${box.id}/../x.jpg|1000`], company.id, box.id));
  throws("rejects oversized photo", () => parsePhotos([`${company.id}/${box.id}/${crypto.randomUUID()}.jpg|${20 * 1024 * 1024}`], company.id, box.id));
  throws("rejects more than 10 photos", () => parsePhotos(Array.from({ length: 11 }, good), company.id, box.id));

  const issue = await reportIssue(session, box.id, issueSchema.parse({ type: "STAIN", severity: "COSMETIC", surface: "FLOOR" }), [good(), good()]);
  await addIssuePhotos(session, issue.id, [good()]);
  const detail = await getContainer(session, box.id);
  const saved = detail!.issues.find((i) => i.id === issue.id);
  ok("photos saved with the issue (2 + 1 added later)", saved?.photos.length === 3);
  await resolveIssue(session, issue.id, { outcome: "ACCEPTED", note: "Photo smoke test" });
}

main().catch((e) => { console.error("ERROR", e); process.exitCode = 1; }).finally(() => owner.$disconnect());
