-- CreateTable
CREATE TABLE "container_issue_photos" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "issueId" UUID NOT NULL,
    "storagePath" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedByUserId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMPTZ,

    CONSTRAINT "container_issue_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "container_issue_photos_storagePath_key" ON "container_issue_photos"("storagePath");

-- CreateIndex
CREATE INDEX "container_issue_photos_issueId_idx" ON "container_issue_photos"("issueId");

-- CreateIndex
CREATE INDEX "container_issue_photos_companyId_idx" ON "container_issue_photos"("companyId");

-- AddForeignKey
ALTER TABLE "container_issue_photos" ADD CONSTRAINT "container_issue_photos_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issue_photos" ADD CONSTRAINT "container_issue_photos_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "container_issues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_issue_photos" ADD CONSTRAINT "container_issue_photos_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================
-- Security for photo records (same company walls as other business tables)
-- =============================================================================
ALTER TABLE "container_issue_photos" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "container_issue_photos" FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON "container_issue_photos" TO app_user;
CREATE POLICY company_isolation ON "container_issue_photos"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));

-- =============================================================================
-- PRIVATE PHOTO STORAGE ("container-photos")
-- =============================================================================
-- Photos are uploaded straight from the signed-in person's browser to
-- Supabase Storage, using their own login (never a secret key). Every file
-- lives under a folder named after its company:
--     <companyId>/<containerId>/<random>.jpg
-- and the rules below only let a person read or add files in folders of
-- companies they belong to. Files can't be changed or deleted through the app.
-- =============================================================================

-- Companies a Supabase login may access (same rules as accessible_company_ids,
-- but keyed by the login's own id instead of app.user_id).
CREATE OR REPLACE FUNCTION app.company_ids_for_login(login_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN login_id IS NULL THEN ARRAY[]::uuid[]
    WHEN EXISTS (SELECT 1 FROM public.users u WHERE u.id = login_id AND u."isPlatformAdmin" AND u."archivedAt" IS NULL) THEN
      COALESCE((SELECT array_agg(c.id) FROM public.companies c), ARRAY[]::uuid[])
    ELSE COALESCE((
      SELECT array_agg(DISTINCT c.id)
        FROM public.memberships m
        JOIN public.users u ON u.id = m."userId" AND u."archivedAt" IS NULL
        JOIN public.companies c
          ON (m."companyId" IS NOT NULL AND c.id = m."companyId")
          OR (m."companyId" IS NULL AND c."organizationId" = m."organizationId")
       WHERE m."userId" = login_id
         AND m."archivedAt" IS NULL
    ), ARRAY[]::uuid[])
  END;
$$;
REVOKE ALL ON FUNCTION app.company_ids_for_login(uuid) FROM PUBLIC, anon;

DO $$
BEGIN
  -- Supabase's storage schema only exists in the real database, not in
  -- Prisma's temporary check database.
  IF to_regclass('storage.objects') IS NULL THEN
    RETURN;
  END IF;

  GRANT USAGE ON SCHEMA app TO authenticated;
  GRANT EXECUTE ON FUNCTION app.company_ids_for_login(uuid) TO authenticated;

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('container-photos', 'container-photos', false, 10485760,
          ARRAY['image/jpeg', 'image/png', 'image/webp'])
  ON CONFLICT (id) DO UPDATE
    SET public = false,
        file_size_limit = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types;

  DROP POLICY IF EXISTS "container photos: read own companies" ON storage.objects;
  CREATE POLICY "container photos: read own companies" ON storage.objects
    FOR SELECT TO authenticated
    USING (
      bucket_id = 'container-photos'
      AND (storage.foldername(name))[1] = ANY (
        SELECT unnest(app.company_ids_for_login(auth.uid()))::text
      )
    );

  DROP POLICY IF EXISTS "container photos: add to own companies" ON storage.objects;
  CREATE POLICY "container photos: add to own companies" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
      bucket_id = 'container-photos'
      AND (storage.foldername(name))[1] = ANY (
        SELECT unnest(app.company_ids_for_login(auth.uid()))::text
      )
    );
  -- No UPDATE or DELETE policies: photos can't be replaced or removed.
END
$$;
