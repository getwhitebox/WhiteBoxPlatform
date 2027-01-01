-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'PHOTOS';

-- CreateTable
CREATE TABLE "job_photos" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "storagePath" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedByUserId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_photos_storagePath_key" ON "job_photos"("storagePath");

-- CreateIndex
CREATE INDEX "job_photos_jobId_idx" ON "job_photos"("jobId");

-- CreateIndex
CREATE INDEX "job_photos_companyId_idx" ON "job_photos"("companyId");

-- AddForeignKey
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- Security: company walls. Trip photos are add-only for the app (like the
-- reminder log): they're a record of how the boxes were left.
-- Files live in the existing private "container-photos" storage, under
--     <companyId>/jobs/<jobId>/<random>.jpg
-- so the existing company-folder storage rules already apply.
-- =============================================================================
ALTER TABLE "job_photos" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "job_photos" FROM anon, authenticated;
REVOKE UPDATE, DELETE ON "job_photos" FROM app_user;
GRANT SELECT, INSERT ON "job_photos" TO app_user;
CREATE POLICY company_isolation_read ON "job_photos"
  FOR SELECT TO app_user
  USING ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation_insert ON "job_photos"
  FOR INSERT TO app_user
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
