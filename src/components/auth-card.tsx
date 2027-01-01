import type { ReactNode } from "react";
import { BrandMark } from "@/components/brand-mark";

/** Centered card used by the login and password pages. */
export function AuthCard({ title, subtitle, children }: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-center justify-center bg-zinc-100 px-4 py-12 dark:bg-zinc-950">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <div className="mb-6 flex items-center gap-3">
          <BrandMark className="h-11 w-11 rounded-xl" />
          <div>
            <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">{title}</h1>
            {subtitle && <p className="text-sm text-zinc-600 dark:text-zinc-400">{subtitle}</p>}
          </div>
        </div>
        {children}
      </div>
    </main>
  );
}

export const inputClass =
  "min-h-12 w-full rounded-xl border border-zinc-500 bg-white px-3 py-2 text-base text-zinc-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/40 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-300";

export const buttonClass =
  "w-full min-h-12 rounded-full bg-brand px-4 py-2.5 font-semibold text-white hover:bg-brand-dark disabled:opacity-60";

export function FormMessage({ error, message }: { error?: string; message?: string }) {
  if (error)
    return (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
        {error}
      </p>
    );
  if (message)
    return (
      <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
        {message}
      </p>
    );
  return null;
}
