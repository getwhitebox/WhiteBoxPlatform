-- CreateEnum
CREATE TYPE "DoorFacing" AS ENUM ('TOWARD_HOUSE', 'TOWARD_STREET', 'OTHER');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "doorFacing" "DoorFacing";

-- AlterTable
ALTER TABLE "rentals" ADD COLUMN     "doorFacing" "DoorFacing";
