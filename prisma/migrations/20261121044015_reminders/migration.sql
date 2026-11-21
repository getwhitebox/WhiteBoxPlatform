-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('DAY_BEFORE', 'ON_MY_WAY');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "remindDayBefore" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "remindOnMyWay" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reminderPhone" TEXT,
ADD COLUMN     "reminderReplyTo" TEXT;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "remindersOff" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'EMAIL',
    "status" "NotificationStatus" NOT NULL,
    "recipient" TEXT,
    "subject" TEXT,
    "reason" TEXT,
    "providerId" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_jobId_idx" ON "notifications"("jobId");

-- CreateIndex
CREATE INDEX "notifications_companyId_createdAt_idx" ON "notifications"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Security: company walls. The reminder log is add-only for the app.
-- =============================================================================
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "notifications" FROM anon, authenticated;
GRANT SELECT, INSERT ON "notifications" TO app_user;
CREATE POLICY company_isolation_read ON "notifications"
  FOR SELECT TO app_user
  USING ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation_insert ON "notifications"
  FOR INSERT TO app_user
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
