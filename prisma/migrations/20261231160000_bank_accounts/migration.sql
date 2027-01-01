-- CreateEnum
CREATE TYPE "BankConnectionStatus" AS ENUM ('ACTIVE', 'NEEDS_SIGN_IN', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "BankTreatment" AS ENUM ('EXPENSE', 'CUSTOMER_PAYMENT', 'OTHER_INCOME', 'NOT_PROFIT', 'TRANSFER');

-- CreateEnum
CREATE TYPE "BankSortedBy" AS ENUM ('AUTO', 'RULE', 'HAND');

-- CreateTable
CREATE TABLE "bank_connections" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "providerItemId" TEXT NOT NULL,
    "accessTokenEnc" TEXT,
    "institutionId" TEXT,
    "institutionName" TEXT NOT NULL,
    "status" "BankConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "cursor" TEXT,
    "lastSyncedAt" TIMESTAMPTZ,
    "lastProblem" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "bank_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mask" TEXT,
    "type" TEXT NOT NULL,
    "balanceCents" INTEGER,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_categories" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "treatment" "BankTreatment" NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "bank_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_transactions" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "providerTxnId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "merchantKey" TEXT NOT NULL,
    "pending" BOOLEAN NOT NULL DEFAULT false,
    "categoryId" UUID,
    "sortedBy" "BankSortedBy",
    "removedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "bank_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_rules" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "merchantKey" TEXT NOT NULL,
    "moneyIn" BOOLEAN NOT NULL,
    "categoryId" UUID NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "bank_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bank_connections_providerItemId_key" ON "bank_connections"("providerItemId");

-- CreateIndex
CREATE INDEX "bank_connections_companyId_idx" ON "bank_connections"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_accounts_providerAccountId_key" ON "bank_accounts"("providerAccountId");

-- CreateIndex
CREATE INDEX "bank_accounts_companyId_idx" ON "bank_accounts"("companyId");

-- CreateIndex
CREATE INDEX "bank_accounts_connectionId_idx" ON "bank_accounts"("connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_categories_companyId_key_key" ON "bank_categories"("companyId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "bank_transactions_providerTxnId_key" ON "bank_transactions"("providerTxnId");

-- CreateIndex
CREATE INDEX "bank_transactions_companyId_date_idx" ON "bank_transactions"("companyId", "date");

-- CreateIndex
CREATE INDEX "bank_transactions_accountId_idx" ON "bank_transactions"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_rules_companyId_merchantKey_moneyIn_key" ON "bank_rules"("companyId", "merchantKey", "moneyIn");

-- AddForeignKey
ALTER TABLE "bank_connections" ADD CONSTRAINT "bank_connections_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "bank_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_categories" ADD CONSTRAINT "bank_categories_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "bank_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "bank_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================
-- Security: bank data is for owners and admins of the company only. Office
-- staff and drivers get nothing, even if the app had a mistake. No deletes.
-- =============================================================================
CREATE OR REPLACE FUNCTION app.finance_company_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN app.current_user_id() IS NULL THEN ARRAY[]::uuid[]
    WHEN app.is_platform_admin() THEN
      COALESCE((SELECT array_agg(c.id) FROM public.companies c), ARRAY[]::uuid[])
    ELSE COALESCE((
      SELECT array_agg(DISTINCT c.id)
        FROM public.memberships m
        JOIN public.users u ON u.id = m."userId" AND u."archivedAt" IS NULL
        JOIN public.companies c
          ON (m."companyId" IS NOT NULL AND c.id = m."companyId")
          OR (m."companyId" IS NULL AND c."organizationId" = m."organizationId")
       WHERE m."userId" = app.current_user_id()
         AND m."archivedAt" IS NULL
         AND m.role IN ('ORG_OWNER', 'ORG_ADMIN', 'COMPANY_ADMIN')
    ), ARRAY[]::uuid[])
  END;
$$;
REVOKE ALL ON FUNCTION app.finance_company_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.finance_company_ids() TO app_user;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_connections', 'bank_accounts', 'bank_categories', 'bank_transactions', 'bank_rules'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO app_user', t);
    EXECUTE format(
      'CREATE POLICY finance_only ON public.%I FOR ALL TO app_user
         USING      ("companyId" = ANY ((SELECT app.finance_company_ids())::uuid[]))
         WITH CHECK ("companyId" = ANY ((SELECT app.finance_company_ids())::uuid[]))', t);
  END LOOP;
END
$$;
