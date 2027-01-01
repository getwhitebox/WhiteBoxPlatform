-- CreateEnum
CREATE TYPE "InsideCheckMethod" AS ENUM ('LOOKED_INSIDE', 'CUSTOMER_CONFIRMED');

-- CreateTable
CREATE TABLE "inside_checks" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "method" "InsideCheckMethod" NOT NULL,
    "confirmedBy" TEXT,
    "checkedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inside_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inside_checks_jobId_idx" ON "inside_checks"("jobId");

-- CreateIndex
CREATE INDEX "inside_checks_companyId_idx" ON "inside_checks"("companyId");

-- AddForeignKey
ALTER TABLE "inside_checks" ADD CONSTRAINT "inside_checks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inside_checks" ADD CONSTRAINT "inside_checks_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inside_checks" ADD CONSTRAINT "inside_checks_checkedByUserId_fkey" FOREIGN KEY ("checkedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================
-- Security: company walls, and a permanent record (safety evidence).
-- App users can only record a check as themselves.
-- =============================================================================
ALTER TABLE "inside_checks" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "inside_checks" FROM anon, authenticated;
REVOKE UPDATE, DELETE ON "inside_checks" FROM app_user;
GRANT SELECT, INSERT ON "inside_checks" TO app_user;
CREATE POLICY company_isolation_read ON "inside_checks"
  FOR SELECT TO app_user
  USING ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation_insert ON "inside_checks"
  FOR INSERT TO app_user
  WITH CHECK (
    "companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[])
    AND "checkedByUserId"::text = current_setting('app.user_id', true)
  );

CREATE TRIGGER inside_checks_permanent
  BEFORE UPDATE OR DELETE ON "inside_checks"
  FOR EACH ROW EXECUTE FUNCTION app.prevent_history_change();
CREATE TRIGGER inside_checks_no_truncate
  BEFORE TRUNCATE ON "inside_checks"
  FOR EACH STATEMENT EXECUTE FUNCTION app.prevent_history_change();
