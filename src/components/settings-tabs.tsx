"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function SettingsTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={pathname.startsWith(t.href) ? "page" : undefined}
          className="inline-flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-medium text-zinc-700 ring-1 ring-zinc-300 hover:bg-zinc-50 aria-[current=page]:bg-brand aria-[current=page]:text-white aria-[current=page]:ring-brand md:min-h-9 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
