-- CreateEnum
CREATE TYPE "IssueType" AS ENUM ('STAIN', 'DIRTY', 'DENT', 'RUST', 'DOOR_LOCK', 'LEAK', 'ODOR', 'OTHER');

-- CreateEnum
CREATE TYPE "IssueSurface" AS ENUM ('FLOOR', 'LEFT_WALL', 'RIGHT_WALL', 'BACK_WALL', 'CEILING', 'DOORS', 'EXTERIOR');

-- CreateEnum
CREATE TYPE "IssueZone" AS ENUM ('DOOR_END', 'MIDDLE', 'BACK_END');

-- CreateEnum
CREATE TYPE "IssueSide" AS ENUM ('LEFT', 'CENTER', 'RIGHT');

-- CreateEnum
CREATE TYPE "IssueSeverity" AS ENUM ('COSMETIC', 'NEEDS_CLEANING', 'NEEDS_REPAIR', 'OUT_OF_SERVICE');

-- CreateEnum
CREATE TYPE "IssueStatus" AS ENUM ('OPEN', 'RESOLVED', 'ACCEPTED');

-- AlterEnum
ALTER TYPE "ContainerEventType" ADD VALUE 'ISSUE_RESOLVED';

-- AlterTable
ALTER TABLE "container_events" ADD COLUMN     "containerIssueId" UUID;

-- CreateTable
CREATE TABLE "container_issues" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "containerId" UUID NOT NULL,
    "type" "IssueType" NOT NULL,
    "severity" "IssueSeverity" NOT NULL DEFAULT 'COSMETIC',
    "surface" "IssueSurface",
    "zone" "IssueZone",
    "side" "IssueSide",
    "approxSize" TEXT,
    "description" TEXT,
    "status" "IssueStatus" NOT NULL DEFAULT 'OPEN',
    "projectId" UUID,
    "reportedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reportedByUserId" UUID,
    "resolvedAt" TIMESTAMPTZ,
    "resolvedByUserId" UUID,
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "container_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "container_issues_companyId_status_idx" ON "container_issues"("companyId", "status");

-- CreateIndex
CREATE INDEX "container_issues_containerId_status_idx" ON "container_issues"("containerId", "status");

-- AddForeignKey
ALTER TABLE "container_events" ADD CONSTRAINT "container_events_containerIssueId_fkey" FOREIGN KEY ("containerIssueId") REFERENCES "container_issues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issues" ADD CONSTRAINT "container_issues_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issues" ADD CONSTRAINT "container_issues_containerId_fkey" FOREIGN KEY ("containerId") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issues" ADD CONSTRAINT "container_issues_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issues" ADD CONSTRAINT "container_issues_reportedByUserId_fkey" FOREIGN KEY ("reportedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issues" ADD CONSTRAINT "container_issues_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================
-- Security: same company walls as every other business table (docs/SECURITY.md).
-- Issues are never deleted: they are resolved or accepted, and every report
-- and resolution is also written to the permanent container history.
-- =============================================================================
ALTER TABLE "container_issues" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "container_issues" FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON "container_issues" TO app_user;
CREATE POLICY company_isolation ON "container_issues"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
