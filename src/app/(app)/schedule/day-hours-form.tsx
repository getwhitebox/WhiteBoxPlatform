"use client";
// Change the working hours for one specific day.
import { useActionState, useState } from "react";
import { BlocksEditor } from "@/components/blocks-editor";
import { FormError, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import { checkBlocks, type Block } from "@/lib/hours";
import type { ActionState } from "@/server/forms";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function DayHoursForm({ action, date, blocks, changed, note }: {
  action: Action;
  date: string;
  blocks: Block[];
  changed: boolean;
  note: string | null;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [mode, setMode] = useState<"custom" | "closed">(blocks.length === 0 ? "closed" : "custom");
  const [edit, setEdit] = useState<Block[]>(blocks.length ? blocks : [["08:00", "09:00"]]);
  const problem = mode === "custom" ? checkBlocks(edit) : null;

  return (
    <details className="mt-2" open={Boolean(state.error)}>
      <summary className={`${btn.link} cursor-pointer`}>Change hours for this day</summary>
      <form action={formAction} className="mt-3 space-y-3 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="blocks" value={JSON.stringify(edit)} />
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="sr-only">Hours for this day</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" value="custom" checked={mode === "custom"} onChange={() => setMode("custom")} />
            Working these hours
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" value="closed" checked={mode === "closed"} onChange={() => setMode("closed")} />
            Closed this day
          </label>
        </fieldset>
        {mode === "custom" && <BlocksEditor blocks={edit} onChange={setEdit} label="This day" />}
        {problem && <p className="text-xs text-red-700 dark:text-red-300">{problem}</p>}
        <TextField name="note" label="Reason (optional)" placeholder="e.g. Holiday, appointment" defaultValue={note ?? ""} className="max-w-sm" />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending || Boolean(problem)} className={btn.primary}>
            {pending ? "Saving…" : "Save hours for this day"}
          </button>
          {state.message && !state.error && <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>}
          <FormError error={state.error ?? state.fieldErrors?.blocks?.[0]} />
        </div>
      </form>
      {changed && (
        <form action={formAction} className="mt-2">
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="mode" value="usual" />
          <button type="submit" disabled={pending} className={btn.link}>
            Go back to the usual hours for this day
          </button>
        </form>
      )}
    </details>
  );
}
