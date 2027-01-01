// =============================================================================
// SECURITY TESTS – prove the database rules actually protect the data.
// Run with:  npm run test:security
//
// Runs against the DEVELOPMENT database (DATABASE_URL in .env).
// Every test runs inside a transaction that is rolled back at the end, so the
// test companies and users it creates are never saved.
// =============================================================================
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";

const db = new Client({ connectionString: process.env.DATABASE_URL });

before(async () => {
  await db.connect();
});
after(async () => {
  await db.end();
});

// ---------------------------------------------------------------- helpers ---

async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await db.query(sql, params)).rows as T[];
}

/** Run a test inside a transaction that is always rolled back. */
async function inRollback(fn: () => Promise<void>) {
  await db.query("BEGIN");
  try {
    await fn();
  } finally {
    await db.query("ROLLBACK");
  }
}

/** Act as a logged-in app user (restricted role + user id). */
async function actAs(userId: string | null) {
  await db.query("SET LOCAL ROLE app_user");
  await db.query("SELECT set_config('app.user_id', $1, true)", [userId ?? ""]);
}

/** Go back to the database owner (used for setting up test data). */
async function actAsOwner() {
  await db.query("RESET ROLE");
  await db.query("SELECT set_config('app.user_id', '', true)");
}

/** Assert that a statement is refused by the database. */
async function expectRefused(sql: string, params: unknown[] = [], pattern?: RegExp) {
  await db.query("SAVEPOINT attempt");
  let error: Error | undefined;
  try {
    await db.query(sql, params);
  } catch (e) {
    error = e as Error;
  }
  await db.query("ROLLBACK TO SAVEPOINT attempt");
  assert.ok(error, `Expected the database to refuse:\n  ${sql}`);
  if (pattern) assert.match(error.message, pattern);
}

async function count(sql: string, params: unknown[] = []) {
  const [row] = await q<{ n: string }>(sql, params);
  return Number(row.n);
}

// ------------------------------------------------------------ test world ---
// Builds (inside the rolled-back transaction):
//   Org A = the real "White Box" org
//     Company A  = White Box Mobile Storage (40 real WB containers)
//     Company A2 = "Acquired Co" (1 container AC001)
//   Org B = "Other Storage Org" (a licensee)
//     Company B  = "Other Storage Co" (1 container OS001)
// Users: staffA, companyAdminA, orgAdminA, staffB, platformAdmin, outsider

async function buildWorld() {
  await actAsOwner();
  const [orgA] = await q<{ id: string }>(`SELECT id FROM organizations WHERE slug = 'white-box'`);
  const [companyA] = await q<{ id: string }>(
    `SELECT id FROM companies WHERE "organizationId" = $1 AND slug = 'white-box-mobile-storage'`,
    [orgA.id],
  );
  assert.ok(orgA && companyA, "Seed data missing – run: npx prisma db seed");

  const id = async () => (await q<{ id: string }>("SELECT gen_random_uuid() AS id"))[0].id;

  async function makeCompany(orgId: string, name: string, slug: string, prefix: string) {
    const companyId = await id();
    await q(
      `INSERT INTO companies (id, "organizationId", name, slug, "unitPrefix", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, now())`,
      [companyId, orgId, name, slug, prefix],
    );
    const typeId = await id();
    await q(
      `INSERT INTO container_types (id, "companyId", name, "lengthFt", "widthFt", "heightFt", "updatedAt")
       VALUES ($1, $2, '16 ft', 16, 8, 8, now())`,
      [typeId, companyId],
    );
    const containerId = await id();
    await q(
      `INSERT INTO containers (id, "companyId", "unitNumber", "containerTypeId", "updatedAt")
       VALUES ($1, $2, $3, $4, now())`,
      [containerId, companyId, `${prefix}001`, typeId],
    );
    return { companyId, typeId, containerId };
  }

  const a2 = await makeCompany(orgA.id, "Acquired Co", "acquired-co-test", "AC");
  const orgBId = await id();
  await q(
    `INSERT INTO organizations (id, name, slug, "updatedAt") VALUES ($1, 'Other Storage Org', 'other-org-test', now())`,
    [orgBId],
  );
  const b = await makeCompany(orgBId, "Other Storage Co", "other-co-test", "OS");

  async function makeUser(label: string, isPlatformAdmin = false) {
    const userId = await id();
    await q(
      `INSERT INTO users (id, email, "isPlatformAdmin", "updatedAt") VALUES ($1, $2, $3, now())`,
      [userId, `${label}-${userId}@test.invalid`, isPlatformAdmin],
    );
    return userId;
  }
  async function grant(userId: string, orgId: string, companyId: string | null, role: string) {
    await q(
      `INSERT INTO memberships (id, "userId", "organizationId", "companyId", role, "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, $4::"Role", now())`,
      [userId, orgId, companyId, role],
    );
  }

  const staffA = await makeUser("staffA");
  await grant(staffA, orgA.id, companyA.id, "OFFICE_STAFF");
  const companyAdminA = await makeUser("companyAdminA");
  await grant(companyAdminA, orgA.id, companyA.id, "COMPANY_ADMIN");
  const orgAdminA = await makeUser("orgAdminA");
  await grant(orgAdminA, orgA.id, null, "ORG_ADMIN");
  const staffB = await makeUser("staffB");
  await grant(staffB, orgBId, b.companyId, "OFFICE_STAFF");
  const platformAdmin = await makeUser("platformAdmin", true);
  const outsider = await makeUser("outsider");

  return {
    orgA: orgA.id,
    orgB: orgBId,
    companyA: companyA.id,
    companyA2: a2.companyId,
    companyB: b.companyId,
    containerB: b.containerId,
    containerA2: a2.containerId,
    users: { staffA, companyAdminA, orgAdminA, staffB, platformAdmin, outsider },
  };
}

const visibleContainers = () => count(`SELECT count(*) AS n FROM containers`);
const visibleCompanies = () => count(`SELECT count(*) AS n FROM companies`);

// ================================================================= TESTS ===

describe("1. The back door is closed", () => {
  test("every table has row-level security switched on", async () => {
    const unprotected = await q<{ relname: string }>(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`);
    assert.deepEqual(unprotected.map((r) => r.relname), [], "Tables without protection");
  });

  test("Supabase public web roles (anon, authenticated) have no access to any table", async () => {
    const leaks = await q<{ grantee: string; table_name: string }>(`
      SELECT grantee, table_name FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')`);
    assert.deepEqual(leaks, [], "Public roles still have access");
  });

  test("the app role cannot read Prisma's internal migration table", async () => {
    await inRollback(async () => {
      await actAs(null);
      await expectRefused(`SELECT * FROM _prisma_migrations`, [], /permission denied/);
    });
  });
});

describe("2. Company walls", () => {
  test("with no logged-in user, nothing is visible", async () => {
    await inRollback(async () => {
      await buildWorld();
      await actAs(null);
      assert.equal(await visibleContainers(), 0);
      assert.equal(await visibleCompanies(), 0);
    });
  });

  test("a user with no memberships sees nothing", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.outsider);
      assert.equal(await visibleContainers(), 0);
    });
  });

  test("White Box staff see only White Box containers (all of them)", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const fleet = await count(`SELECT count(*) AS n FROM containers WHERE "companyId" = $1`, [w.companyA]);
      await actAs(w.users.staffA);
      const rows = await q<{ companyId: string }>(`SELECT DISTINCT "companyId" FROM containers`);
      assert.deepEqual(rows.map((r) => r.companyId), [w.companyA]);
      assert.equal(await visibleContainers(), fleet);
      assert.equal(await visibleCompanies(), 1);
    });
  });

  test("another organization's staff cannot see any White Box data", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffB);
      assert.equal(await visibleContainers(), 1);
      assert.equal(
        await count(`SELECT count(*) AS n FROM containers WHERE "companyId" = $1`, [w.companyA]),
        0,
      );
      assert.equal(await count(`SELECT count(*) AS n FROM locations WHERE "companyId" = $1`, [w.companyA]), 0);
    });
  });

  test("an org-wide admin sees every company in their organization – but not other organizations", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const fleet = await count(`SELECT count(*) AS n FROM containers WHERE "companyId" = $1`, [w.companyA]);
      await actAs(w.users.orgAdminA);
      const ids = (await q<{ id: string }>(`SELECT id FROM companies`)).map((r) => r.id).sort();
      assert.deepEqual(ids, [w.companyA, w.companyA2].sort());
      assert.equal(await visibleContainers(), fleet + 1); // White Box fleet + 1 Acquired Co box
    });
  });

  test("a platform admin sees everything", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.platformAdmin);
      const ids = (await q<{ id: string }>(`SELECT id FROM companies`)).map((r) => r.id);
      for (const c of [w.companyA, w.companyA2, w.companyB]) assert.ok(ids.includes(c));
    });
  });

  test("staff cannot create a customer in another company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO customers (id, "companyId", "displayName", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'Sneaky', now())`,
        [w.companyB],
        /row-level security/,
      );
    });
  });

  test("staff can create a customer in their own company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      const rows = await q(
        `INSERT INTO customers (id, "companyId", "displayName", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'Test Customer', now()) RETURNING id`,
        [w.companyA],
      );
      assert.equal(rows.length, 1);
    });
  });

  test("customer categories are separated by company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffB);
      assert.equal(
        await count(`SELECT count(*) AS n FROM customer_categories WHERE "companyId" = $1`, [w.companyA]),
        0,
      );
      await expectRefused(
        `INSERT INTO customer_categories (id, "companyId", name, "updatedAt")
         VALUES (gen_random_uuid(), $1, 'Sneaky', now())`,
        [w.companyA],
        /row-level security/,
      );
    });
  });

  test("condition reports are separated by company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO container_issues (id, "companyId", "containerId", type, "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, 'STAIN', now())`,
        [w.companyB, w.containerB],
        /row-level security/,
      );
      await expectRefused(`DELETE FROM container_issues`, [], /permission denied/);
    });
  });

  test("the reminder log can't be read across companies, edited or deleted", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffB);
      assert.equal(await count(`SELECT count(*) AS n FROM notifications WHERE "companyId" = $1`, [w.companyA]), 0);
      await expectRefused(`UPDATE notifications SET status = 'SENT'`, [], /permission denied/);
      await expectRefused(`DELETE FROM notifications`, [], /permission denied/);
    });
  });

  test("inside checks can't cross companies, be faked for someone else, edited or deleted", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const add = `INSERT INTO inside_checks (id, "companyId", "jobId", method, "checkedByUserId") VALUES (gen_random_uuid(), $1, $2, 'LOOKED_INSIDE', $3)`;
      const job = crypto.randomUUID();
      await q(`INSERT INTO jobs (id, "companyId", type, "scheduledDate", "updatedAt") VALUES ($1, $2, 'DELIVERY', now(), now())`, [job, w.companyA]);
      await actAs(w.users.staffA);
      await expectRefused(add, [w.companyA, job, w.users.staffB], /row-level security/);
      await q(add, [w.companyA, job, w.users.staffA]);
      assert.equal(await count(`SELECT count(*) AS n FROM inside_checks WHERE "jobId" = $1`, [job]), 1);
      await expectRefused(`UPDATE inside_checks SET "confirmedBy" = 'x'`, [], /permission denied/);
      await expectRefused(`DELETE FROM inside_checks`, [], /permission denied/);
      await actAsOwner();
      await actAs(w.users.staffB);
      assert.equal(await count(`SELECT count(*) AS n FROM inside_checks WHERE "companyId" = $1`, [w.companyA]), 0);
      await expectRefused(add, [w.companyA, job, w.users.staffB], /row-level security/);
      await actAsOwner();
      await expectRefused(`UPDATE inside_checks SET "confirmedBy" = 'x' WHERE "jobId" = $1`, [job], /permanent history/);
      await expectRefused(`DELETE FROM inside_checks WHERE "jobId" = $1`, [job], /permanent history/);
    });
  });

  test("trip photos can't cross companies, be edited or deleted", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffB);
      assert.equal(await count(`SELECT count(*) AS n FROM job_photos WHERE "companyId" = $1`, [w.companyA]), 0);
      await expectRefused(
        `INSERT INTO job_photos (id, "companyId", "jobId", "storagePath", "contentType", "sizeBytes")
         VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'x.jpg', 'image/jpeg', 1)`,
        [w.companyA],
        /row-level security/,
      );
      await expectRefused(`UPDATE job_photos SET "storagePath" = 'y.jpg'`, [], /permission denied/);
      await expectRefused(`DELETE FROM job_photos`, [], /permission denied/);
    });
  });

  test("texts can't cross companies, be rewritten or deleted – only marked read", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsOwner();
      const [t] = await q<{ id: string }>(
        `INSERT INTO text_messages (id, "companyId", direction, phone, body, status)
         VALUES (gen_random_uuid(), $1, 'IN', '+14355550100', 'hi', 'RECEIVED') RETURNING id`,
        [w.companyB],
      );
      await actAs(w.users.staffA);
      assert.equal(await count(`SELECT count(*) AS n FROM text_messages WHERE id = $1`, [t.id]), 0);
      await expectRefused(
        `INSERT INTO text_messages (id, "companyId", direction, phone, body, status) VALUES (gen_random_uuid(), $1, 'OUT', '+14355550100', 'x', 'SENT')`,
        [w.companyB],
        /row-level security/,
      );
      await actAs(w.users.staffB);
      const marked = await q(`UPDATE text_messages SET "readAt" = now() WHERE id = $1 RETURNING id`, [t.id]);
      assert.equal(marked.length, 1);
      await expectRefused(`UPDATE text_messages SET body = 'changed' WHERE id = $1`, [t.id], /permission denied/);
      await expectRefused(`DELETE FROM text_messages WHERE id = $1`, [t.id], /permission denied/);
    });
  });

  test("contracts: company walls, staff can't sign, wording and signing record are permanent", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsOwner();
      const [cust] = await q<{ id: string }>(
        `INSERT INTO customers (id, "companyId", "displayName", "updatedAt") VALUES (gen_random_uuid(), $1, 'T', now()) RETURNING id`,
        [w.companyB],
      );
      const make = `INSERT INTO contracts (id, "companyId", "customerId", title, body, "bodyHash", status, "signToken", "expiresAt")
         VALUES (gen_random_uuid(), $1, $2, 'T', 'words', 'h', $3::"ContractStatus", md5(random()::text), now() + interval '1 day') RETURNING id`;
      const [c] = await q<{ id: string }>(make, [w.companyB, cust.id, "SENT"]);
      await q(`INSERT INTO contract_events (id, "companyId", "contractId", type) VALUES (gen_random_uuid(), $1, $2, 'CREATED')`, [w.companyB, c.id]);

      await actAs(w.users.staffA);
      assert.equal(await count(`SELECT count(*) AS n FROM contracts WHERE id = $1`, [c.id]), 0);
      assert.equal(await count(`SELECT count(*) AS n FROM contract_events WHERE "contractId" = $1`, [c.id]), 0);

      await actAs(w.users.staffB);
      await expectRefused(`UPDATE contracts SET status = 'SIGNED' WHERE id = $1`, [c.id], /only the customer's signing page/);
      await expectRefused(`UPDATE contracts SET signature = '{"typed":"x"}' WHERE id = $1`, [c.id], /only the customer's signing page/);
      await expectRefused(make, [w.companyB, cust.id, "SIGNED"], /only the customer's signing page/);
      await expectRefused(`UPDATE contracts SET body = 'other' WHERE id = $1`, [c.id], /never be changed/);
      await expectRefused(`DELETE FROM contracts WHERE id = $1`, [c.id], /permission denied/);
      await expectRefused(`UPDATE contract_events SET detail = 'x' WHERE "contractId" = $1`, [c.id], /permission denied/);

      await actAsOwner();
      await q(`UPDATE contracts SET status = 'SIGNED' WHERE id = $1`, [c.id]);
      await expectRefused(`UPDATE contracts SET status = 'VOID' WHERE id = $1`, [c.id], /never be changed/);
      await expectRefused(`DELETE FROM contracts WHERE id = $1`, [c.id], /never deleted/);
      await expectRefused(`DELETE FROM contract_events WHERE "contractId" = $1`, [c.id], /permanent history/);
    });
  });

  test("schedule day changes are separated by company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO schedule_overrides (id, "companyId", date, blocks, "updatedAt")
         VALUES (gen_random_uuid(), $1, '2030-01-01', '[]', now())`,
        [w.companyB],
        /row-level security/,
      );
    });
  });

  test("staff cannot change another company's container", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      const changed = await db.query(`UPDATE containers SET notes = 'hacked' WHERE id = $1`, [w.containerB]);
      assert.equal(changed.rowCount, 0);
    });
  });

  test("staff cannot move their own record into another company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `UPDATE containers SET "companyId" = $1 WHERE "unitNumber" = 'WB001' AND "companyId" = $2`,
        [w.companyB, w.companyA],
        /row-level security/,
      );
    });
  });
});

describe("2b. Rentals", () => {
  test("a box can't be on two open rentals at once", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsOwner();
      const [cust] = await q<{ id: string }>(
        `INSERT INTO customers (id, "companyId", "displayName", "updatedAt") VALUES (gen_random_uuid(), $1, 'T', now()) RETURNING id`,
        [w.companyA2],
      );
      const [site] = await q<{ id: string }>(
        `INSERT INTO projects (id, "companyId", "customerId", name, "updatedAt") VALUES (gen_random_uuid(), $1, $2, 'S', now()) RETURNING id`,
        [w.companyA2, cust.id],
      );
      const rent = `INSERT INTO rentals (id, "companyId", "projectId", "containerId", status, "rateCents", "updatedAt")
                    VALUES (gen_random_uuid(), $1, $2, $3, 'RESERVED', 18500, now())`;
      await q(rent, [w.companyA2, site.id, w.containerA2]);
      await expectRefused(rent, [w.companyA2, site.id, w.containerA2], /rentals_one_open_rental_per_container|duplicate key/);
    });
  });

  test("staff cannot create a rental in another company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsOwner();
      const [cust] = await q<{ id: string }>(
        `INSERT INTO customers (id, "companyId", "displayName", "updatedAt") VALUES (gen_random_uuid(), $1, 'T', now()) RETURNING id`,
        [w.companyB],
      );
      const [site] = await q<{ id: string }>(
        `INSERT INTO projects (id, "companyId", "customerId", name, "updatedAt") VALUES (gen_random_uuid(), $1, $2, 'S', now()) RETURNING id`,
        [w.companyB, cust.id],
      );
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO rentals (id, "companyId", "projectId", "containerId", status, "rateCents", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, 'RESERVED', 18500, now())`,
        [w.companyB, site.id, w.containerB],
        /row-level security/,
      );
    });
  });
});

describe("2c. Invoices and payments", () => {
  /** An invoice with one line and one payment in company B (set up as the owner). */
  async function invoiceInB(w: Awaited<ReturnType<typeof buildWorld>>) {
    await actAsOwner();
    const [cust] = await q<{ id: string }>(
      `INSERT INTO customers (id, "companyId", "displayName", "updatedAt") VALUES (gen_random_uuid(), $1, 'T', now()) RETURNING id`,
      [w.companyB],
    );
    const [inv] = await q<{ id: string }>(
      `INSERT INTO invoices (id, "companyId", "customerId", number, "issueDate", "dueDate", "totalCents", "payToken", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, 'OS-1', '2030-01-01', '2030-01-01', 10000, md5(random()::text), now()) RETURNING id`,
      [w.companyB, cust.id],
    );
    await q(
      `INSERT INTO invoice_lines (id, "companyId", "invoiceId", kind, description, "unitCents", "amountCents")
       VALUES (gen_random_uuid(), $1, $2, 'OTHER', 'Test', 10000, 10000)`,
      [w.companyB, inv.id],
    );
    const [pay] = await q<{ id: string }>(
      `INSERT INTO payments (id, "companyId", "invoiceId", "amountCents", method, "receivedAt")
       VALUES (gen_random_uuid(), $1, $2, 10000, 'CHECK', now()) RETURNING id`,
      [w.companyB, inv.id],
    );
    return { customerId: cust.id, invoiceId: inv.id, paymentId: pay.id };
  }

  test("invoices, charges and payments can't be seen or changed across companies", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const b = await invoiceInB(w);
      await actAs(w.users.staffA);
      assert.equal(await count(`SELECT count(*) AS n FROM invoices WHERE id = $1`, [b.invoiceId]), 0);
      assert.equal(await count(`SELECT count(*) AS n FROM invoice_lines WHERE "invoiceId" = $1`, [b.invoiceId]), 0);
      assert.equal(await count(`SELECT count(*) AS n FROM payments WHERE "invoiceId" = $1`, [b.invoiceId]), 0);
      // An update that can't see the row changes nothing.
      await q(`UPDATE invoices SET status = 'VOID' WHERE id = $1`, [b.invoiceId]);
      await actAsOwner();
      const [row] = await q<{ status: string }>(`SELECT status FROM invoices WHERE id = $1`, [b.invoiceId]);
      assert.equal(row.status, "OPEN");
    });
  });

  test("staff cannot record a payment or charge in another company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const b = await invoiceInB(w);
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO payments (id, "companyId", "invoiceId", "amountCents", method, "receivedAt")
         VALUES (gen_random_uuid(), $1, $2, 500, 'CASH', now())`,
        [w.companyB, b.invoiceId],
        /row-level security/,
      );
      await expectRefused(
        `INSERT INTO invoice_lines (id, "companyId", "invoiceId", kind, description, "unitCents", "amountCents")
         VALUES (gen_random_uuid(), $1, $2, 'OTHER', 'Sneaky', 1, 1)`,
        [w.companyB, b.invoiceId],
        /row-level security/,
      );
    });
  });

  test("payments are permanent: no edits or deletes, even by the owner", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const b = await invoiceInB(w);
      await actAs(w.users.staffB);
      await expectRefused(`UPDATE payments SET "amountCents" = 1 WHERE id = $1`, [b.paymentId], /permission denied/);
      await expectRefused(`DELETE FROM payments WHERE id = $1`, [b.paymentId], /permission denied/);
      await actAsOwner();
      await expectRefused(`UPDATE payments SET "amountCents" = 1 WHERE id = $1`, [b.paymentId], /permanent history/);
      await expectRefused(`DELETE FROM payments WHERE id = $1`, [b.paymentId], /permanent history/);
      await expectRefused(
        `INSERT INTO payments (id, "companyId", "invoiceId", "amountCents", method, "receivedAt") VALUES (gen_random_uuid(), $1, $2, 0, 'CASH', now())`,
        [w.companyB, b.invoiceId],
        /payments_amount_positive/,
      );
    });
  });

  test("the same charge can't be billed twice", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const b = await invoiceInB(w);
      const line = `INSERT INTO invoice_lines (id, "companyId", "invoiceId", kind, description, "unitCents", "amountCents", "billingKey")
                    VALUES (gen_random_uuid(), $1, $2, 'RENT', 'Rent', 100, 100, 'rent:x:2030-01-01')`;
      await q(line, [w.companyB, b.invoiceId]);
      await expectRefused(line, [w.companyB, b.invoiceId], /invoice_lines_billingKey_open_key|duplicate key/);
    });
  });
});

describe("2d. Bank data", () => {
  test("only owners and admins of the company can see or add bank data; nobody deletes it", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      const add = `INSERT INTO bank_connections (id, "companyId", provider, "providerItemId", "institutionName", "updatedAt") VALUES (gen_random_uuid(), $1, 'demo', gen_random_uuid()::text, 'Test', now())`;
      const see = `SELECT count(*) AS n FROM bank_connections WHERE "companyId" = $1`;
      await actAs(w.users.companyAdminA);
      const before = await count(see, [w.companyA]);
      await q(add, [w.companyA]);
      assert.equal(await count(see, [w.companyA]), before + 1);
      await expectRefused(add, [w.companyB], /row-level security/);
      await expectRefused(`DELETE FROM bank_connections`, [], /permission denied/);
      await actAs(w.users.orgAdminA);
      assert.equal(await count(see, [w.companyA]), before + 1);
      // Office staff of the same company, another company, and nobody: nothing.
      for (const who of [w.users.staffA, w.users.staffB, w.users.outsider, null]) {
        await actAs(who);
        for (const t of ["bank_connections", "bank_accounts", "bank_categories", "bank_transactions", "bank_rules"]) assert.equal(await count(`SELECT count(*) AS n FROM ${t}`), 0, t);
        await expectRefused(add, [w.companyA], /row-level security/);
      }
    });
  });
});

describe("3. Nothing is ever deleted", () => {
  test("the app cannot delete records (archive instead)", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.platformAdmin); // even the most powerful app user
      await expectRefused(`DELETE FROM containers WHERE "unitNumber" = 'WB001'`, [], /permission denied/);
      await expectRefused(`DELETE FROM customers`, [], /permission denied/);
    });
  });
});

describe("4. History is permanent", () => {
  test("app users can add container history but not edit or delete it", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      const [ev] = await q<{ id: string }>(
        `INSERT INTO container_events (id, "companyId", "containerId", type, "occurredAt")
         SELECT gen_random_uuid(), "companyId", id, 'NOTE', now() FROM containers
          WHERE "unitNumber" = 'WB001' AND "companyId" = $1
         RETURNING id`,
        [w.companyA],
      );
      assert.ok(ev, "adding history should work");
      await expectRefused(`UPDATE container_events SET notes = 'changed' WHERE id = $1`, [ev.id]);
      await expectRefused(`DELETE FROM container_events WHERE id = $1`, [ev.id]);
    });
  });

  test("even the database owner cannot edit or delete container history", async () => {
    await inRollback(async () => {
      await actAsOwner();
      await expectRefused(`UPDATE container_events SET notes = 'changed'`, [], /permanent history/);
      await expectRefused(`DELETE FROM container_events`, [], /permanent history/);
      await expectRefused(`TRUNCATE container_events`, [], /permanent history/);
    });
  });

  test("even the database owner cannot edit or delete the audit log", async () => {
    await inRollback(async () => {
      await actAsOwner();
      await q(
        `INSERT INTO audit_log (id, action, "entityType") VALUES (gen_random_uuid(), 'test', 'Test')`,
      );
      await expectRefused(`UPDATE audit_log SET action = 'changed'`, [], /permanent history/);
      await expectRefused(`DELETE FROM audit_log`, [], /permanent history/);
    });
  });

  test("users cannot record history in another company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO container_events (id, "companyId", "containerId", type, "occurredAt")
         VALUES (gen_random_uuid(), $1, $2, 'NOTE', now())`,
        [w.companyB, w.containerB],
        /row-level security/,
      );
    });
  });
});

describe("4b. Photo storage", () => {
  /** Act as a signed-in Supabase login (how browsers reach photo storage). */
  async function actAsLogin(userId: string | null) {
    await db.query("SET LOCAL ROLE authenticated");
    const claims = JSON.stringify(userId ? { sub: userId, role: "authenticated" } : { role: "anon" });
    await db.query("SELECT set_config('request.jwt.claims', $1, true)", [claims]);
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
  }
  const addPhoto = (companyId: string) =>
    `INSERT INTO storage.objects (bucket_id, name) VALUES ('container-photos', '${companyId}/test/${Date.now()}-${Math.random()}.jpg')`;

  test("the photo storage area is private", async () => {
    const [bucket] = await q<{ public: boolean }>(`SELECT public FROM storage.buckets WHERE id = 'container-photos'`);
    assert.equal(bucket?.public, false);
  });

  test("staff can add photos to their own company's folder", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsLogin(w.users.staffA);
      await db.query(addPhoto(w.companyA));
    });
  });

  test("staff cannot add photos to another company's folder", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsLogin(w.users.staffB);
      await expectRefused(addPhoto(w.companyA), [], /row-level security/);
    });
  });

  test("staff cannot see another company's photos, and nobody can delete them", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsOwner();
      await db.query(addPhoto(w.companyA));
      await actAsLogin(w.users.staffB);
      assert.equal(
        await count(`SELECT count(*) AS n FROM storage.objects WHERE bucket_id = 'container-photos' AND name LIKE $1`, [`${w.companyA}/%`]),
        0,
      );
      await actAsLogin(w.users.staffA);
      assert.ok(
        (await count(`SELECT count(*) AS n FROM storage.objects WHERE bucket_id = 'container-photos' AND name LIKE $1`, [`${w.companyA}/%`])) > 0,
      );
      const deleted = await db.query(`DELETE FROM storage.objects WHERE bucket_id = 'container-photos'`).catch(() => ({ rowCount: 0 }));
      assert.equal(deleted.rowCount ?? 0, 0);
    });
  });

  test("people who aren't signed in can't see or add photos", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAsLogin(null);
      await expectRefused(addPhoto(w.companyA), [], /row-level security/);
    });
  });
});

describe("5. Roles and permissions", () => {
  test("nobody can make themselves a platform admin", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `UPDATE users SET "isPlatformAdmin" = true WHERE id = $1`,
        [w.users.staffA],
        /permission denied/,
      );
    });
  });

  test("users can update their own name", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      const r = await db.query(`UPDATE users SET "fullName" = 'New Name' WHERE id = $1`, [w.users.staffA]);
      assert.equal(r.rowCount, 1);
    });
  });

  test("office staff cannot grant anyone a role", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.staffA);
      await expectRefused(
        `INSERT INTO memberships (id, "userId", "organizationId", "companyId", role, "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, 'COMPANY_ADMIN', now())`,
        [w.users.staffA, w.orgA, w.companyA],
        /row-level security/,
      );
    });
  });

  test("a company admin can add staff to their own company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.companyAdminA);
      const r = await db.query(
        `INSERT INTO memberships (id, "userId", "organizationId", "companyId", role, "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, 'DRIVER', now())`,
        [w.users.outsider, w.orgA, w.companyA],
      );
      assert.equal(r.rowCount, 1);
    });
  });

  test("a company admin cannot grant organization-wide roles", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.companyAdminA);
      await expectRefused(
        `INSERT INTO memberships (id, "userId", "organizationId", "companyId", role, "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, NULL, 'ORG_ADMIN', now())`,
        [w.users.companyAdminA, w.orgA],
        /row-level security/,
      );
      await expectRefused(
        `INSERT INTO memberships (id, "userId", "organizationId", "companyId", role, "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, 'ORG_OWNER', now())`,
        [w.users.companyAdminA, w.orgA, w.companyA],
        /row-level security/,
      );
    });
  });

  test("a company admin cannot add users to a different company", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.companyAdminA);
      await expectRefused(
        `INSERT INTO memberships (id, "userId", "organizationId", "companyId", role, "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, 'OFFICE_STAFF', now())`,
        [w.users.outsider, w.orgA, w.companyA2],
        /row-level security/,
      );
    });
  });

  test("only platform admins can create new companies", async () => {
    await inRollback(async () => {
      const w = await buildWorld();
      await actAs(w.users.orgAdminA);
      await expectRefused(
        `INSERT INTO companies (id, "organizationId", name, slug, "unitPrefix", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'New Co', 'new-co', 'NC', now())`,
        [w.orgA],
        /row-level security/,
      );
    });
  });
});
