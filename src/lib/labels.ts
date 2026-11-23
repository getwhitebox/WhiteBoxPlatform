// Plain-English labels for values stored in the database.
import type {
  ContainerStatus,
  ContainerCondition,
  ContainerEventType,
  IssueSeverity,
  IssueStatus,
  IssueSide,
  IssueSurface,
  IssueType,
  IssueZone,
} from "@/generated/prisma/client";

/** In the order they're shown on the dashboard. */
export const CONTAINER_STATUS_LABELS: Record<ContainerStatus, string> = {
  AVAILABLE: "Available",
  ON_RENT: "On rent",
  IN_STORAGE: "In storage",
  RESERVED: "Reserved",
  IN_TRANSIT: "In transit",
  MAINTENANCE: "Maintenance",
  RETIRED: "Retired",
};


export const CONTAINER_CONDITION_LABELS: Record<ContainerCondition, string> = {
  NEW: "New",
  GOOD: "Good",
  FAIR: "Fair",
  POOR: "Poor",
  DAMAGED: "Damaged",
};

export const EVENT_LABELS: Record<ContainerEventType, string> = {
  ADDED_TO_FLEET: "Added to fleet",
  DELIVERED: "Delivered",
  PICKED_UP: "Picked up",
  RELOCATED: "Relocated",
  SWAPPED: "Swapped",
  TRANSFERRED_LOCATION: "Moved to another yard",
  TRANSFERRED_COMPANY: "Transferred to another company",
  STATUS_CHANGED: "Status changed",
  CONDITION_CHANGED: "Condition changed",
  INSPECTED: "Inspected",
  DAMAGE_REPORTED: "Issue reported",
  ISSUE_RESOLVED: "Issue resolved",
  MAINTENANCE_STARTED: "Maintenance started",
  MAINTENANCE_COMPLETED: "Maintenance completed",
  RETIRED: "Retired",
  NOTE: "Note",
};

export const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  STAIN: "Stain",
  DIRTY: "Dirty / needs cleaning",
  DENT: "Dent",
  RUST: "Rust",
  DOOR_LOCK: "Door / lock problem",
  LEAK: "Leak",
  ODOR: "Odor",
  OTHER: "Other",
};

export const ISSUE_SURFACE_LABELS: Record<IssueSurface, string> = {
  FLOOR: "Floor",
  LEFT_WALL: "Left wall",
  RIGHT_WALL: "Right wall",
  BACK_WALL: "Back wall (closed end)",
  CEILING: "Ceiling",
  DOORS: "Doors",
  EXTERIOR: "Outside of box",
};

export const ISSUE_ZONE_LABELS: Record<IssueZone, string> = {
  DOOR_END: "Door end",
  MIDDLE: "Middle",
  BACK_END: "Back end",
};

export const ISSUE_SIDE_LABELS: Record<IssueSide, string> = {
  LEFT: "Left",
  CENTER: "Center",
  RIGHT: "Right",
};

export const ISSUE_SEVERITY_LABELS: Record<IssueSeverity, string> = {
  COSMETIC: "Cosmetic",
  NEEDS_CLEANING: "Needs cleaning",
  NEEDS_REPAIR: "Needs repair",
  OUT_OF_SERVICE: "Out of service",
};

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  OPEN: "Open",
  RESOLVED: "Resolved",
  ACCEPTED: "Accepted as wear",
};

export const CLEANLINESS_LABELS = {
  CLEAN: "Clean",
  NEEDS_SWEEP: "Needs sweep",
  NEEDS_WASH: "Needs wash",
} as const;
export type Cleanliness = keyof typeof CLEANLINESS_LABELS;

/** "Floor · door end, left" */
export function issueLocation(i: { surface: IssueSurface | null; zone: IssueZone | null; side: IssueSide | null }) {
  const where = [i.zone && ISSUE_ZONE_LABELS[i.zone].toLowerCase(), i.side && ISSUE_SIDE_LABELS[i.side].toLowerCase()]
    .filter(Boolean)
    .join(", ");
  return [i.surface && ISSUE_SURFACE_LABELS[i.surface], where].filter(Boolean).join(" · ");
}

export const RENTAL_STATUS_LABELS = {
  RESERVED: "Reserved",
  ACTIVE: "Out",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
} as const;

export const RENTAL_LOCATION_LABELS = {
  SITE: "At job site",
  STORAGE: "In storage yard",
  NEW_ADDRESS: "At new address",
} as const;

export const DOOR_FACING_LABELS = {
  TOWARD_HOUSE: "Toward the house",
  TOWARD_STREET: "Toward the street",
  OTHER: "Other (see placement notes)",
} as const;
export const DOOR_FACING_OPTIONS = Object.entries(DOOR_FACING_LABELS).map(([value, label]) => ({ value, label }));

export const JOB_TYPE_LABELS = {
  DELIVERY: "Delivery",
  TO_STORAGE: "To storage yard",
  FROM_STORAGE: "From storage",
  PICKUP: "Pickup",
  RELOCATION: "Relocation",
  SWAP: "Swap",
  SERVICE: "Service visit",
} as const;

export const JOB_STATUS_LABELS = {
  SCHEDULED: "Scheduled",
  EN_ROUTE: "On the way",
  COMPLETED: "Done",
  CANCELLED: "Cancelled",
} as const;

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** "10:00" → "10:00 AM" */
export function formatTime(hhmm: string | null | undefined) {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Planned 10:00 with ±30 → "9:30 AM – 10:30 AM". Empty time → "Any time". */
export function arrivalWindow(hhmm: string | null | undefined, windowMinutes: number) {
  if (!hhmm) return "Any time";
  const [h, m] = hhmm.split(":").map(Number);
  const mins = h * 60 + m;
  const fmt = (t: number) => {
    const c = Math.min(Math.max(t, 0), 24 * 60 - 1);
    return formatTime(`${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`);
  };
  return windowMinutes > 0 ? `${fmt(mins - windowMinutes)} – ${fmt(mins + windowMinutes)}` : fmt(mins);
}

export const RATE_PERIOD_LABELS = { MONTHLY: "/mo", WEEKLY: "/wk", DAILY: "/day" } as const;

/** "$185.00/mo" */
export function formatRate(cents: number, period: keyof typeof RATE_PERIOD_LABELS) {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${RATE_PERIOD_LABELS[period]}`;
}

/** A rental's current stage in plain words, e.g. "In storage yard". */
export function rentalStage(r: {
  status: keyof typeof RENTAL_STATUS_LABELS;
  location: keyof typeof RENTAL_LOCATION_LABELS;
}) {
  return r.status === "ACTIVE" ? RENTAL_LOCATION_LABELS[r.location] : RENTAL_STATUS_LABELS[r.status];
}

/** Whole days between a date and now. */
export function daysSince(d: Date | null | undefined) {
  if (!d) return null;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / (24 * 3600 * 1000)));
}

export const INVOICE_STATUS_LABELS = { OPEN: "Open", PAID: "Paid", VOID: "Void" } as const;

export const LINE_KIND_LABELS = {
  FIRST_SERVICE: "Delivery + first period",
  RENT: "Rent",
  DELIVERY: "Delivery",
  REDELIVERY: "Redelivery",
  PICKUP: "Pickup",
  CLEANING: "Cleaning",
  DAMAGE: "Damage",
  OTHER: "Other",
  CREDIT: "Credit",
} as const;

export const PAYMENT_METHOD_LABELS = {
  CARD: "Card",
  BANK: "Bank (ACH)",
  CASH: "Cash",
  CHECK: "Check",
  SQUARE: "Square",
  OTHER: "Other",
} as const;

export const TAX_CATEGORY_LABELS = { SERVICE: "Service", RENTAL: "Rental" } as const;
