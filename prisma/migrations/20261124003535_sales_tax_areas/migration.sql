-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "taxIncluded" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "taxAreaId" UUID,
ADD COLUMN     "taxCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taxRateMilli" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "taxIncluded" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "newTaxAreaId" UUID,
ADD COLUMN     "taxAreaId" UUID;

-- CreateTable
CREATE TABLE "tax_areas" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'UT',
    "cities" TEXT[],
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    "archivedAt" TIMESTAMPTZ,

    CONSTRAINT "tax_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rates" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "taxAreaId" UUID NOT NULL,
    "rateMilli" INTEGER NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_areas_companyId_code_key" ON "tax_areas"("companyId", "code");

-- CreateIndex
CREATE INDEX "tax_rates_companyId_idx" ON "tax_rates"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rates_taxAreaId_effectiveFrom_key" ON "tax_rates"("taxAreaId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_taxAreaId_fkey" FOREIGN KEY ("taxAreaId") REFERENCES "tax_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_newTaxAreaId_fkey" FOREIGN KEY ("newTaxAreaId") REFERENCES "tax_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_taxAreaId_fkey" FOREIGN KEY ("taxAreaId") REFERENCES "tax_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_areas" ADD CONSTRAINT "tax_areas_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_taxAreaId_fkey" FOREIGN KEY ("taxAreaId") REFERENCES "tax_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Security: company walls on the new tables (docs/SECURITY.md). Rates are
-- never deleted: a new rate is a new row with a later "effectiveFrom".
-- ---------------------------------------------------------------------------
ALTER TABLE "tax_areas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tax_rates" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "tax_areas", "tax_rates" FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON "tax_areas", "tax_rates" TO app_user;
CREATE POLICY company_isolation ON "tax_areas"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation ON "tax_rates"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));

-- ---------------------------------------------------------------------------
-- Starting data for White Box: Washington County, UT tax areas and combined
-- general rates from the Utah State Tax Commission table labelled 2026-04
-- (https://tax.utah.gov/sales/rates). TO VERIFY against the current quarter.
-- ---------------------------------------------------------------------------
WITH c AS (SELECT id FROM companies WHERE slug = 'white-box-mobile-storage'),
areas(name, code, cities, rate) AS (VALUES
  ('Washington County (unincorporated)', '27-000', ARRAY[]::text[], 6450),
  ('Apple Valley',  '27-002', ARRAY['Apple Valley'], 6450),
  ('Enterprise',    '27-005', ARRAY['Enterprise'], 6450),
  ('Hurricane',     '27-008', ARRAY['Hurricane'], 7080),
  ('Ivins',         '27-010', ARRAY['Ivins'], 6750),
  ('La Verkin',     '27-011', ARRAY['La Verkin','LaVerkin'], 7080),
  ('Leeds',         '27-012', ARRAY['Leeds'], 6780),
  ('New Harmony',   '27-015', ARRAY['New Harmony'], 6450),
  ('Rockville',     '27-019', ARRAY['Rockville'], 6780),
  ('St. George',    '27-020', ARRAY['St George','St. George','Saint George'], 6750),
  ('Santa Clara',   '27-021', ARRAY['Santa Clara'], 6750),
  ('Springdale',    '27-023', ARRAY['Springdale'], 8380),
  ('Toquerville',   '27-024', ARRAY['Toquerville'], 6780),
  ('Virgin',        '27-026', ARRAY['Virgin'], 7780),
  ('Washington',    '27-027', ARRAY['Washington'], 6750),
  ('Hildale',       '27-035', ARRAY['Hildale'], 6450)
),
ins AS (
  INSERT INTO tax_areas (id, "companyId", name, code, state, cities, "updatedAt")
  SELECT gen_random_uuid(), c.id, a.name, a.code, 'UT', a.cities, now() FROM c, areas a
  RETURNING id, "companyId", code
)
INSERT INTO tax_rates (id, "companyId", "taxAreaId", "rateMilli", "effectiveFrom", source)
SELECT gen_random_uuid(), ins."companyId", ins.id, a.rate, DATE '2026-04-01',
       'Utah State Tax Commission rate table 2026-04 – please verify'
FROM ins JOIN areas a ON a.code = ins.code;
