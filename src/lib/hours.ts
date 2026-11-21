// Working hours as time blocks, e.g. [["08:00","09:00"],["17:00","18:00"]].
// Shared by the server (checks) and the browser (editors).
import { formatTime } from "@/lib/labels";

export type Block = [string, string];
/** weekday "0" (Sunday) … "6" (Saturday) → blocks; missing/empty = day off */
export type WeekHours = Record<string, Block[]>;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Returns an error message, or null if the blocks are valid. */
export function checkBlocks(blocks: Block[]): string | null {
  if (blocks.length > 6) return "Use at most 6 time blocks in a day.";
  for (const [a, b] of blocks) {
    if (!TIME.test(a) || !TIME.test(b)) return "Enter times like 08:00.";
    if (toMinutes(a) >= toMinutes(b)) return `A block must end after it starts (${formatTime(a)} – ${formatTime(b)}).`;
  }
  const sorted = [...blocks].sort((x, y) => toMinutes(x[0]) - toMinutes(y[0]));
  for (let i = 1; i < sorted.length; i++) {
    if (toMinutes(sorted[i][0]) < toMinutes(sorted[i - 1][1])) return "Time blocks can't overlap.";
  }
  return null;
}

export const sortBlocks = (blocks: Block[]) => [...blocks].sort((x, y) => toMinutes(x[0]) - toMinutes(y[0]));

/** "8:00 AM – 9:00 AM, 5:00 PM – 6:00 PM" or "Closed" */
export function formatBlocks(blocks: Block[]) {
  if (blocks.length === 0) return "Closed";
  return sortBlocks(blocks)
    .map(([a, b]) => `${formatTime(a)} – ${formatTime(b)}`)
    .join(", ");
}

/** Does a trip starting at `start` for `minutes` fit inside one block? */
export function fitsInBlocks(blocks: Block[], start: string, minutes: number) {
  const s = toMinutes(start);
  const e = s + minutes;
  return blocks.some(([a, b]) => s >= toMinutes(a) && e <= toMinutes(b));
}

/** Parse stored JSON safely (anything unexpected → day off). */
export function parseBlocks(value: unknown): Block[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (b): b is Block => Array.isArray(b) && b.length === 2 && typeof b[0] === "string" && typeof b[1] === "string",
  );
}

export function parseWeek(value: unknown): WeekHours {
  const out: WeekHours = {};
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^[0-6]$/.test(k)) {
        const blocks = parseBlocks(v);
        if (blocks.length) out[k] = sortBlocks(blocks);
      }
    }
  }
  return out;
}
