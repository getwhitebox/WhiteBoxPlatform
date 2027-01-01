import Link from "next/link";
import { btn } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md space-y-4 rounded-2xl bg-white p-6 text-center ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">We couldn&apos;t find that</h1>
      <p className="text-zinc-600 dark:text-zinc-400">It may have been removed, or it belongs to another company.</p>
      <Link href="/" className={btn.primary}>
        Go to Home
      </Link>
    </div>
  );
}
