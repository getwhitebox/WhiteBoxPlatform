-- Texting: who may be texted, which number each company texts from, and every
-- text in and out.

ALTER TABLE "companies" ADD COLUMN "textNumber" TEXT,
ADD COLUMN "remindByText" BOOLEAN NOT NULL DEFAULT true;
CREATE UNIQUE INDEX "companies_textNumber_key" ON "companies"("textNumber");

ALTER TABLE "customers" ADD COLUMN "textsOk" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "textsOkAt" TIMESTAMPTZ,
ADD COLUMN "textsStoppedAt" TIMESTAMPTZ;

CREATE TYPE "TextDirection" AS ENUM ('IN', 'OUT');
CREATE TYPE "TextStatus" AS ENUM ('SENT', 'DELIVERED', 'FAILED', 'RECEIVED');

CREATE TABLE "text_messages" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "customerId" UUID,
    "direction" "TextDirection" NOT NULL,
    "phone" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mediaCount" INTEGER NOT NULL DEFAULT 0,
    "status" "TextStatus" NOT NULL,
    "reason" TEXT,
    "providerId" TEXT,
    "sentByUserId" UUID,
    "readAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "text_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "text_messages_providerId_key" ON "text_messages"("providerId");
CREATE INDEX "text_messages_companyId_phone_createdAt_idx" ON "text_messages"("companyId", "phone", "createdAt");
CREATE INDEX "text_messages_customerId_idx" ON "text_messages"("customerId");
ALTER TABLE "text_messages" ADD CONSTRAINT "text_messages_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "text_messages" ADD CONSTRAINT "text_messages_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Security: company walls. The app may only mark texts as read; what was said,
-- to whom and whether it arrived can't be rewritten.
ALTER TABLE "text_messages" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "text_messages" FROM anon, authenticated;
REVOKE UPDATE, DELETE ON "text_messages" FROM app_user;
GRANT SELECT, INSERT ON "text_messages" TO app_user;
GRANT UPDATE ("readAt") ON "text_messages" TO app_user;
CREATE POLICY company_isolation ON "text_messages"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
