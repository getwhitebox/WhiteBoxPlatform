import type { ContainerStatus } from "@/generated/prisma/client";

/** Badge colour for each container status. */
export const STATUS_TONE: Record<ContainerStatus, "gray" | "green" | "blue" | "amber" | "red"> = {
  AVAILABLE: "green",
  ON_RENT: "blue",
  IN_STORAGE: "blue",
  RESERVED: "amber",
  IN_TRANSIT: "amber",
  MAINTENANCE: "red",
  RETIRED: "gray",
};
