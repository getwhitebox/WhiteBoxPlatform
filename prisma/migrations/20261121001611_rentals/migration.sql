-- CreateEnum
CREATE TYPE "RentalLocation" AS ENUM ('SITE', 'STORAGE', 'NEW_ADDRESS');

-- AlterTable
ALTER TABLE "container_types" ADD COLUMN     "defaultDeliveryFeeCents" INTEGER,
ADD COLUMN     "defaultPickupFeeCents" INTEGER;

-- AlterTable
ALTER TABLE "rentals" ADD COLUMN     "location" "RentalLocation" NOT NULL DEFAULT 'SITE',
ADD COLUMN     "storageLocationId" UUID,
ADD COLUMN     "storedSince" DATE;

-- AddForeignKey
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_storageLocationId_fkey" FOREIGN KEY ("storageLocationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================
-- A box can be on at most ONE open rental (reserved or active) at a time.
-- Enforced by the database itself, so double-booking is impossible even if
-- two people click at the same moment.
-- =============================================================================
CREATE UNIQUE INDEX "rentals_one_open_rental_per_container"
  ON "rentals" ("containerId")
  WHERE status IN ('RESERVED', 'ACTIVE');
