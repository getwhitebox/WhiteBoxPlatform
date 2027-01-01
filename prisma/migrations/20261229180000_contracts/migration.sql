-- Contracts the customer signs electronically.

CREATE TYPE "ContractStatus" AS ENUM ('SENT', 'SIGNED', 'VOID');
CREATE TYPE "ContractEventType" AS ENUM ('CREATED', 'EMAILED', 'VIEWED', 'SIGNED', 'VOIDED', 'COPY_EMAILED');

CREATE TABLE "contract_templates" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    "archivedAt" TIMESTAMPTZ,

    CONSTRAINT "contract_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "contracts" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "projectId" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "bodyHash" TEXT NOT NULL,
    "status" "ContractStatus" NOT NULL DEFAULT 'SENT',
    "signToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "sentTo" TEXT,
    "signerName" TEXT,
    "signature" JSONB,
    "initials" JSONB,
    "signedAt" TIMESTAMPTZ,
    "signerIp" TEXT,
    "signerUserAgent" TEXT,
    "signedPdf" BYTEA,
    "signedPdfHash" TEXT,
    "voidReason" TEXT,
    "createdByUserId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contracts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "contract_events" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "type" "ContractEventType" NOT NULL,
    "detail" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "contract_templates_companyId_idx" ON "contract_templates"("companyId");
CREATE UNIQUE INDEX "contracts_signToken_key" ON "contracts"("signToken");
CREATE INDEX "contracts_companyId_status_idx" ON "contracts"("companyId", "status");
CREATE INDEX "contracts_customerId_idx" ON "contracts"("customerId");
CREATE INDEX "contract_events_contractId_idx" ON "contract_events"("contractId");

ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contract_events" ADD CONSTRAINT "contract_events_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contract_events" ADD CONSTRAINT "contract_events_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Security: company walls, plus rules that make a signature worth something:
--   • the wording of a contract never changes after it's made
--   • a signed contract never changes at all, for any role, including the owner
--   • people signed in to the app can't mark a contract signed – only the
--     customer's signing page can
--   • the signing record is add-only
-- =============================================================================
ALTER TABLE "contract_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contracts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "contract_templates", "contracts", "contract_events" FROM anon, authenticated;
REVOKE DELETE ON "contract_templates", "contracts" FROM app_user;
REVOKE UPDATE, DELETE ON "contract_events" FROM app_user;
GRANT SELECT, INSERT, UPDATE ON "contract_templates", "contracts" TO app_user;
GRANT SELECT, INSERT ON "contract_events" TO app_user;

CREATE POLICY company_isolation ON "contract_templates"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation ON "contracts"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
CREATE POLICY company_isolation ON "contract_events"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));

CREATE FUNCTION app.protect_contract()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'contracts can be voided but never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'SIGNED' THEN
      RAISE EXCEPTION 'a signed contract can never be changed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF (NEW.id, NEW."companyId", NEW."customerId", NEW.title, NEW.body, NEW."bodyHash", NEW."createdAt")
       IS DISTINCT FROM
       (OLD.id, OLD."companyId", OLD."customerId", OLD.title, OLD.body, OLD."bodyHash", OLD."createdAt") THEN
      RAISE EXCEPTION 'the wording of a contract can never be changed' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF current_user = 'app_user'
     AND (NEW.status = 'SIGNED' OR NEW.signature IS NOT NULL OR NEW.initials IS NOT NULL OR NEW."signedAt" IS NOT NULL OR NEW."signedPdf" IS NOT NULL) THEN
    RAISE EXCEPTION 'only the customer''s signing page can sign a contract' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER contracts_protect
  BEFORE INSERT OR UPDATE OR DELETE ON public.contracts
  FOR EACH ROW EXECUTE FUNCTION app.protect_contract();
CREATE TRIGGER contracts_no_truncate
  BEFORE TRUNCATE ON public.contracts
  FOR EACH STATEMENT EXECUTE FUNCTION app.prevent_history_change();
CREATE TRIGGER contract_events_add_only
  BEFORE UPDATE OR DELETE ON public.contract_events
  FOR EACH ROW EXECUTE FUNCTION app.prevent_history_change();
CREATE TRIGGER contract_events_no_truncate
  BEFORE TRUNCATE ON public.contract_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.prevent_history_change();
