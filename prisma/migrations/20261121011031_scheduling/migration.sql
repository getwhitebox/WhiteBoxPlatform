/*
  Warnings:

  - You are about to drop the column `windowEnd` on the `jobs` table. All the data in the column will be lost.
  - You are about to drop the column `windowStart` on the `jobs` table. All the data in the column will be lost.

*/
-- AlterEnum
ALTER TYPE "JobStatus" ADD VALUE 'EN_ROUTE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JobType" ADD VALUE 'TO_STORAGE';
ALTER TYPE "JobType" ADD VALUE 'FROM_STORAGE';

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "scheduleDayEnd" TEXT NOT NULL DEFAULT '17:00',
ADD COLUMN     "scheduleDayStart" TEXT NOT NULL DEFAULT '08:00',
ADD COLUMN     "scheduleJobMinutes" JSONB NOT NULL DEFAULT '{"DELIVERY":60,"TO_STORAGE":60,"FROM_STORAGE":60,"PICKUP":60,"RELOCATION":60,"SWAP":75,"SERVICE":45}',
ADD COLUMN     "scheduleWindowMinutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "scheduleWorkDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[];

-- AlterTable
ALTER TABLE "jobs" DROP COLUMN "windowEnd",
DROP COLUMN "windowStart",
ADD COLUMN     "cancelledAt" TIMESTAMPTZ,
ADD COLUMN     "deliverTo" "RentalLocation",
ADD COLUMN     "durationMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "onMyWayAt" TIMESTAMPTZ,
ADD COLUMN     "plannedTime" TEXT,
ADD COLUMN     "stopOrder" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "windowMinutes" INTEGER NOT NULL DEFAULT 30;
