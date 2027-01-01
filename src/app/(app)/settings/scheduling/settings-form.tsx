"use client";
import { useActionState, useState } from "react";
import { BlocksEditor } from "@/components/blocks-editor";
import { FieldGroup, FormError, TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import { checkBlocks, formatBlocks, type Block, type WeekHours } from "@/lib/hours";
import { WEEKDAY_LABELS } from "@/lib/labels";
import type { ActionState } from "@/server/forms";
import type { ScheduleSettings } from "@/server/jobs";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

export function ScheduleSettingsForm({ action, settings }: { action: Action; settings: ScheduleSettings }) {
  const [state, formAction, pending] = useActionState(action, {});
  const [hours, setHours] = useState<WeekHours>(settings.hours);
  const err = (n: string) => state.fieldErrors?.[n];
  const m = (t: string) => String(settings.jobMinutes[t] ?? 60);
  const setDay = (d: number, blocks: Block[]) => setHours((h) => ({ ...h, [String(d)]: blocks }));
  const copyToAll = (d: number) =>
    setHours((h) => Object.fromEntries(ORDER.map((x) => [String(x), (h[String(x)]?.length ?? 0) > 0 || x === d ? [...(h[String(d)] ?? [])] : []])));

  return (
    <form action={formAction} className="max-w-3xl space-y-4">
      <input type="hidden" name="hours" value={JSON.stringify(hours)} />

      <FieldGroup title="Arrival window" description="Customers are told the planned time plus or minus this many minutes.">
        <TextField
          name="windowMinutes"
          label="Window (± minutes)"
          inputMode="numeric"
          defaultValue={state.values?.windowMinutes ?? String(settings.windowMinutes)}
          error={err("windowMinutes")}
          hint="30 means a 10:00 stop is shown as 9:30 – 10:30. Use 0 for an exact time."
          className="max-w-xs"
        />
      </FieldGroup>

      <FieldGroup
        title="Usual working hours"
        description="Each day can have several time blocks, e.g. 8:00–9:00 and 5:00–6:00. Days with no blocks are days off. You can also change the hours for one specific day from the Schedule."
      >
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {ORDER.map((d) => {
            const blocks = hours[String(d)] ?? [];
            const working = blocks.length > 0;
            const problem = working ? checkBlocks(blocks) : null;
            return (
              <li key={d} className="py-3">
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <label className="flex w-20 items-center gap-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    <input
                      type="checkbox"
                      checked={working}
                      onChange={(e) => setDay(d, e.target.checked ? [["08:00", "17:00"]] : [])}
                    />
                    {WEEKDAY_LABELS[d]}
                  </label>
                  <span className="text-sm text-zinc-600 dark:text-zinc-400">{working ? formatBlocks(blocks) : "Day off"}</span>
                  {working && (
                    <button type="button" onClick={() => copyToAll(d)} className={btn.link}>
                      Copy to all working days
                    </button>
                  )}
                </div>
                {working && <BlocksEditor blocks={blocks} onChange={(b) => setDay(d, b)} label={WEEKDAY_LABELS[d]} />}
                {problem && <p className="mt-1 text-xs text-red-700 dark:text-red-300">{problem}</p>}
              </li>
            );
          })}
        </ul>
        {err("hours") && <p className="text-sm text-red-700 dark:text-red-300">{err("hours")![0]}</p>}
      </FieldGroup>

      <FieldGroup title="Typical trip length (minutes)" description="Used to plan the day and warn about overlapping trips. Can be changed on any trip.">
        <div className="grid gap-3 sm:grid-cols-4">
          <TextField name="DELIVERY" label="Delivery" inputMode="numeric" defaultValue={state.values?.DELIVERY ?? m("DELIVERY")} error={err("DELIVERY")} />
          <TextField name="TO_STORAGE" label="To storage" inputMode="numeric" defaultValue={state.values?.TO_STORAGE ?? m("TO_STORAGE")} error={err("TO_STORAGE")} />
          <TextField name="FROM_STORAGE" label="From storage" inputMode="numeric" defaultValue={state.values?.FROM_STORAGE ?? m("FROM_STORAGE")} error={err("FROM_STORAGE")} />
          <TextField name="PICKUP" label="Pickup" inputMode="numeric" defaultValue={state.values?.PICKUP ?? m("PICKUP")} error={err("PICKUP")} />
        </div>
      </FieldGroup>

      <FormError error={state.error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={btn.primary}>
          {pending ? "Saving…" : "Save settings"}
        </button>
        {state.message && !state.error && <span className="text-sm text-emerald-700 dark:text-emerald-300">{state.message}</span>}
      </div>
    </form>
  );
}
