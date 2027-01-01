"use client";
import Link from "next/link";
import { useEffect } from "react";
import { btn } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="mx-auto max-w-md space-y-4 rounded-2xl bg-white p-6 text-center ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">This page couldn&apos;t load</h1>
      <p className="text-zinc-600 dark:text-zinc-400">Check your internet connection and try again. If you just saved something, look for it before you enter it again.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={() => retry()} className={btn.primary}>
          Try again
        </button>
        <Link href="/" className={btn.secondary}>
          Go to Home
        </Link>
      </div>
    </div>
  );
}
