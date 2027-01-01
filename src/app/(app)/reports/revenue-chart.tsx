// Bar chart for the revenue report. The table on the page has the same numbers.
import { formatMoney } from "@/lib/format";

/** A round number at or above v, for the top line of the chart. */
function niceTop(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 3, 4, 6, 8, 10].find((n) => n * p >= v) ?? 10) * p;
}
const whole = (cents: number) => formatMoney(cents).replace(".00", "");

export function RevenueChart({ bars }: { bars: { key: string; label: string; short: string; cents: number }[] }) {
  const top = niceTop(Math.max(100, ...bars.map((b) => b.cents)));
  const low = Math.min(0, ...bars.map((b) => b.cents));
  const bottom = low < 0 ? -niceTop(-low) : 0;
  const range = top - bottom;
  const at = (v: number) => `${((top - v) / range) * 100}%`;
  const lines = [top, top / 2, 0, ...(bottom < 0 ? [bottom] : [])];
  const every = bars.length > 16 ? 5 : 1; // label every 5th day so numbers don't collide
  const crowded = bars.length > 7 && /^[A-Z]/.test(bars[0].short); // month names shrink to one letter on phones

  return (
    <div role="img" aria-label="Bar chart. The same numbers are in the table further down." className="grid grid-cols-[auto_1fr] gap-x-2 pt-10 text-xs text-zinc-600 dark:text-zinc-400">
      <div className="relative h-52 w-14">
        {lines.map((v) => (
          <span key={v} className="absolute right-0 -translate-y-1/2 tabular-nums" style={{ top: at(v) }}>{whole(v)}</span>
        ))}
      </div>
      <div className="relative h-52">
        {lines.map((v) => (
          <span key={v} className={`absolute inset-x-0 border-t ${v === 0 ? "border-zinc-400" : "border-zinc-200 dark:border-zinc-800"}`} style={{ top: at(v) }} />
        ))}
        <div className="absolute inset-0 flex">
          {bars.map((b, i) => (
            <div key={b.key} className="group relative flex-1 px-px hover:bg-brand-soft/50">
              {b.cents !== 0 && (
                <span
                  className={`absolute inset-x-px mx-auto max-w-6 bg-brand group-hover:bg-brand-dark ${b.cents > 0 ? "rounded-t" : "rounded-b"}`}
                  style={{ top: at(Math.max(b.cents, 0)), height: `max(2px, ${(Math.abs(b.cents) / range) * 100}%)` }}
                />
              )}
              <span
                className={`pointer-events-none absolute -top-9 z-10 hidden rounded-lg bg-zinc-900 px-2.5 py-1.5 whitespace-nowrap text-white group-hover:block ${i < bars.length / 3 ? "left-0" : i > (bars.length * 2) / 3 ? "right-0" : "left-1/2 -translate-x-1/2"}`}
              >
                {b.label}: <b>{formatMoney(b.cents)}</b>
              </span>
            </div>
          ))}
        </div>
      </div>
      <span />
      <div className="flex pt-1.5">
        {bars.map((b, i) => (
          <span key={b.key} className="w-0 flex-1 text-center whitespace-nowrap">
            {every === 1 || i === 0 || (i + 1) % every === 0 ? (
              crowded ? (
                <>
                  <span className="sm:hidden">{b.short[0]}</span>
                  <span className="hidden sm:inline">{b.short}</span>
                </>
              ) : (
                b.short
              )
            ) : null}
          </span>
        ))}
      </div>
    </div>
  );
}
