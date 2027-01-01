import Link from "next/link";
import { btn, Card } from "@/components/ui";
import type { NextStep } from "@/server/job-sites";

/** Checklist from booking to delivery. The first open step gets the main button. */
export function NextSteps({ steps }: { steps: NextStep[] }) {
  const left = steps.filter((s) => !s.done);
  if (left.length === 0) return null;
  const next = left.find((s) => s.href);
  return (
    <Card title={`Next steps · ${steps.length - left.length} of ${steps.length} done`}>
      <ol className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {steps.map((s, i) => (
          <li key={i} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
            <span
              aria-hidden="true"
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s.done ? "bg-brand text-white" : "ring-1 ring-zinc-400 dark:ring-zinc-500"}`}
            >
              {s.done ? "✓" : i + 1}
            </span>
            <span className={`min-w-0 flex-1 ${s.done ? "text-zinc-600 dark:text-zinc-400" : "font-medium text-zinc-900 dark:text-zinc-100"}`}>
              {s.label}
              {s.done && <span className="sr-only"> (done)</span>}
            </span>
            {!s.done && s.href && (
              <Link href={s.href} className={s === next ? btn.primary : btn.secondary}>
                {s.action}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
