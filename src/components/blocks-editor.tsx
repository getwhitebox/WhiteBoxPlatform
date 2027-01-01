"use client";
// Edit a list of time blocks for one day, e.g. 8:00–9:00 and 5:00–6:00.
import { btn } from "@/components/ui";
import { fieldClass } from "@/components/form-fields";
import type { Block } from "@/lib/hours";

export function BlocksEditor({ blocks, onChange, label }: {
  blocks: Block[];
  onChange: (blocks: Block[]) => void;
  label: string;
}) {
  const set = (i: number, which: 0 | 1, value: string) =>
    onChange(blocks.map((b, j) => (j === i ? ((which === 0 ? [value, b[1]] : [b[0], value]) as Block) : b)));
  const lastEnd = blocks[blocks.length - 1]?.[1];
  const suggestion: Block = lastEnd && lastEnd < "22:00" ? [lastEnd, `${String(Math.min(23, Number(lastEnd.slice(0, 2)) + 1)).padStart(2, "0")}:${lastEnd.slice(3)}`] : ["08:00", "17:00"];

  return (
    <div className="space-y-2">
      {blocks.map((b, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input
            type="time"
            aria-label={`${label}, block ${i + 1} start`}
            value={b[0]}
            onChange={(e) => set(i, 0, e.target.value)}
            className={`${fieldClass} w-32`}
          />
          <span className="text-sm text-zinc-600 dark:text-zinc-400">to</span>
          <input
            type="time"
            aria-label={`${label}, block ${i + 1} end`}
            value={b[1]}
            onChange={(e) => set(i, 1, e.target.value)}
            className={`${fieldClass} w-32`}
          />
          <button
            type="button"
            onClick={() => onChange(blocks.filter((_, j) => j !== i))}
            className={btn.link}
            aria-label={`Remove ${label} block ${i + 1}`}
          >
            Remove
          </button>
        </div>
      ))}
      {blocks.length < 6 && (
        <button type="button" onClick={() => onChange([...blocks, suggestion])} className={btn.secondary}>
          + Add time block
        </button>
      )}
    </div>
  );
}
