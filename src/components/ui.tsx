// Shared building blocks for app pages.
import Link from "next/link";
import type { ReactNode } from "react";

const base = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-5 py-2 text-sm font-semibold transition-colors disabled:opacity-60 md:min-h-10";

export const btn = {
  primary: `${base} bg-brand text-white hover:bg-brand-dark`,
  secondary: `${base} bg-brand-soft text-brand-dark hover:bg-brand-soft-hover dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700`,
  danger: `${base} bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950 dark:text-red-300`,
  dangerSolid: `${base} bg-red-700 text-white hover:bg-red-800`,
  link: "inline-flex min-h-11 items-center text-sm font-semibold text-brand-dark underline-offset-2 hover:underline md:min-h-6 dark:text-[#7cc0ee]",
};

export function PageHeader({ title, subtitle, back, actions }: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 space-y-2">
      {back && (
        <Link href={back.href} className={btn.link}>
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">{title}</h1>
          {subtitle && <div className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className = "" }: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl bg-white p-4 shadow-sm ring-1 sm:p-5 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const BADGE_TONES = {
  gray: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  green: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  blue: "bg-brand-soft text-brand-dark dark:bg-sky-950 dark:text-sky-300",
  amber: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  red: "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300",
} as const;

export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

/** Shown when a list is empty: say why, and offer the next step. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="space-y-3 rounded-xl bg-zinc-50 px-4 py-6 text-center text-sm text-zinc-600 dark:bg-zinc-950 dark:text-zinc-400">
      <p>{children}</p>
      {action}
    </div>
  );
}

/** Label/value pairs for detail pages. Empty values are skipped. */
export function Details({ items }: { items: [string, ReactNode][] }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (shown.length === 0) return <p className="text-sm text-zinc-600 dark:text-zinc-400">Nothing recorded yet.</p>;
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {shown.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-zinc-600 dark:text-zinc-400">{label}</dt>
          <dd className="break-words text-sm text-zinc-900 dark:text-zinc-100">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
