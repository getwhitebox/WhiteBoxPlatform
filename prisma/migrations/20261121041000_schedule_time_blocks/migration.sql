-- =============================================================================
-- Working hours as TIME BLOCKS (several per day), plus one-off day changes.
-- Existing settings are carried over: each working day gets one block from
-- the old start/end time.
-- =============================================================================

ALTER TABLE "companies"
  ADD COLUMN "scheduleHours" JSONB NOT NULL
  DEFAULT '{"1":[["08:00","17:00"]],"2":[["08:00","17:00"]],"3":[["08:00","17:00"]],"4":[["08:00","17:00"]],"5":[["08:00","17:00"]],"6":[["08:00","17:00"]]}';

UPDATE "companies" c
   SET "scheduleHours" = COALESCE((
         SELECT jsonb_object_agg(d::text, jsonb_build_array(jsonb_build_array(c."scheduleDayStart", c."scheduleDayEnd")))
           FROM unnest(c."scheduleWorkDays") AS d
       ), '{}'::jsonb);

ALTER TABLE "companies"
  DROP COLUMN "scheduleWorkDays",
  DROP COLUMN "scheduleDayStart",
  DROP COLUMN "scheduleDayEnd";

CREATE TABLE "schedule_overrides" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "blocks" JSONB NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "schedule_overrides_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "schedule_overrides_companyId_date_key" ON "schedule_overrides"("companyId", "date");
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Security: company walls. Day changes can be removed (to go back to the
-- usual hours), so DELETE is allowed here — it's a setting, not history.
ALTER TABLE "schedule_overrides" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "schedule_overrides" FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON "schedule_overrides" TO app_user;
CREATE POLICY company_isolation ON "schedule_overrides"
  FOR ALL TO app_user
  USING      ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]))
  WITH CHECK ("companyId" = ANY ((SELECT app.accessible_company_ids())::uuid[]));
