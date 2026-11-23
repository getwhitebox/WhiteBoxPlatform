-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('OPEN', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "InvoiceLineKind" AS ENUM ('FIRST_SERVICE', 'RENT', 'DELIVERY', 'REDELIVERY', 'PICKUP', 'CLEANING', 'DAMAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "TaxCategory" AS ENUM ('SERVICE', 'RENTAL');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CARD', 'BANK', 'CASH', 'CHECK', 'SQUARE', 'OTHER');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "billingAutoCreate" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "billingAutoSend" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "billingDaysBefore" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "firstInvoiceLabel" TEXT NOT NULL DEFAULT 'Delivery and first month of storage service',
ADD COLUMN     "invoiceFooter" TEXT,
ADD COLUMN     "invoicePrefix" TEXT NOT NULL DEFAULT 'INV-',
ADD COLUMN     "nextInvoiceNumber" INTEGER NOT NULL DEFAULT 1001,
ADD COLUMN     "payByBank" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "payByCard" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taxRateBps" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taxRentals" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxServices" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "container_types" ADD COLUMN     "defaultRedeliveryFeeCents" INTEGER;

-- AlterTable
ALTER TABLE "rentals" ADD COLUMN     "autoBill" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "nextBillDate" DATE,
ADD COLUMN     "redeliveryFeeCents" INTEGER;

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "projectId" UUID,
    "number" TEXT NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'OPEN',
    "issueDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "subtotalCents" INTEGER NOT NULL DEFAULT 0,
    "taxCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL DEFAULT 0,
    "paidCents" INTEGER NOT NULL DEFAULT 0,
    "payToken" TEXT NOT NULL,
    "sentAt" TIMESTAMPTZ,
    "sentTo" TEXT,
    "paidAt" TIMESTAMPTZ,
    "paymentPendingAt" TIMESTAMPTZ,
    "paymentPendingMethod" "PaymentMethod",
    "voidedAt" TIMESTAMPTZ,
    "voidReason" TEXT,
    "notes" TEXT,
    "createdByUserId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "rentalId" UUID,
    "jobId" UUID,
    "kind" "InvoiceLineKind" NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitCents" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "taxCategory" "TaxCategory" NOT NULL DEFAULT 'SERVICE',
    "periodStart" DATE,
    "periodEnd" DATE,
    "billingKey" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "voidedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "provider" TEXT,
    "providerRef" TEXT,
    "receivedAt" TIMESTAMPTZ NOT NULL,
    "recordedByUserId" UUID,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_payToken_key" ON "invoices"("payToken");

-- CreateIndex
CREATE INDEX "invoices_companyId_status_dueDate_idx" ON "invoices"("companyId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "invoices_customerId_idx" ON "invoices"("customerId");

-- CreateIndex
CREATE INDEX "invoices_projectId_idx" ON "invoices"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_companyId_number_key" ON "invoices"("companyId", "number");

-- CreateIndex
CREATE INDEX "invoice_lines_invoiceId_idx" ON "invoice_lines"("invoiceId");

-- CreateIndex
CREATE INDEX "invoice_lines_rentalId_idx" ON "invoice_lines"("rentalId");

-- CreateIndex
CREATE INDEX "invoice_lines_jobId_idx" ON "invoice_lines"("jobId");

-- CreateIndex
CREATE INDEX "payments_invoiceId_idx" ON "payments"("invoiceId");

-- CreateIndex
CREATE INDEX "payments_companyId_receivedAt_idx" ON "payments"("companyId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_providerRef_key" ON "payments"("provider", "providerRef");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_rentalId_fkey" FOREIGN KEY ("rentalId") REFERENCES "rentals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The same charge can't be billed twice (ignoring voided lines).
CREATE UNIQUE INDEX "invoice_lines_billingKey_open_key" ON "invoice_lines"("companyId", "billingKey")
  WHERE "billingKey" IS NOT NULL AND "voidedAt" IS NULL;

-- Money can't be negative or zero.
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amountCents" > 0);

-- Rentals that already exist are billed in Square today: don't start
-- invoicing them automatically. (Turn billing on per rental when ready.)
UPDATE "rentals" SET "autoBill" = false;

-- =============================================================================
-- Security: company walls on all three tables.
-- Invoices and their lines can be changed (e.g. voided) but never deleted.
-- Payments are permanent: add-only for everyone, including the owner.
-- =============================================================================
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "invoices", "invoice_lines", "payments" FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON "invoices", "invoice_lines" TO app_user;
CREATE POLICY company_isolation ON "invoices"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation ON "invoice_lines"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));

REVOKE UPDATE, DELETE ON "payments" FROM app_user;
GRANT SELECT, INSERT ON "payments" TO app_user;
CREATE POLICY company_isolation_read ON "payments"
  FOR SELECT TO app_user
  USING ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation_insert ON "payments"
  FOR INSERT TO app_user
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));

CREATE TRIGGER payments_add_only
  BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION app.prevent_history_change();
CREATE TRIGGER payments_no_truncate
  BEFORE TRUNCATE ON public.payments
  FOR EACH STATEMENT EXECUTE FUNCTION app.prevent_history_change();
