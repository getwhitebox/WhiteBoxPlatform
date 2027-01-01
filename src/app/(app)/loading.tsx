/** Gray outline of the page while it loads. */
export default function Loading() {
  return (
    <div role="status" className="appear-late">
      <span className="sr-only">Loading…</span>
      <div aria-hidden="true" className="animate-pulse space-y-4">
        <div className="h-8 w-48 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-11 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
        <div className="space-y-px overflow-hidden rounded-2xl">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-4 bg-white p-4 dark:bg-zinc-900">
              <div className="flex-1 space-y-2">
                <div className="h-4 w-2/5 rounded bg-zinc-200 dark:bg-zinc-800" />
                <div className="h-3 w-3/5 rounded bg-zinc-200 dark:bg-zinc-800" />
              </div>
              <div className="h-6 w-16 rounded-full bg-zinc-200 dark:bg-zinc-800" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
