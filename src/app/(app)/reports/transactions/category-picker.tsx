"use client";
// Saves as soon as a category is chosen.
import { useState, useTransition } from "react";
import { fieldClass } from "@/components/form-fields";
import type { ActionState } from "@/server/forms";

export function CategoryPicker({ action, value, options, label }: { action: (categoryId: string) => Promise<ActionState>; value: string; options: { id: string; name: string }[]; label: string }) {
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div className="col-span-2 sm:col-span-1">
      <select
        key={value}
        aria-label={`What was ${label} for?`}
        defaultValue={value}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          start(async () => setState(await action(next)));
        }}
        className={`${fieldClass} ${value ? "" : "border-brand!"}`}
      >
        <option value="" disabled>What was it for?</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
      <p role="status" className={`text-xs ${state.error ? "text-red-700" : "text-zinc-600 dark:text-zinc-400"}`}>{pending ? "Saving…" : (state.error ?? state.message)}</p>
    </div>
  );
}
