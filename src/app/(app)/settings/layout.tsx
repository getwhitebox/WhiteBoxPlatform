import Link from "next/link";
import type { ReactNode } from "react";

const TABS = [
  { href: "/settings/categories", label: "Customer categories" },
  { href: "/settings/container-types", label: "Container types & pricing" },
  { href: "/settings/scheduling", label: "Scheduling" },
  { href: "/settings/yards", label: "Yards" },
  { href: "/settings/reminders", label: "Reminders" },
  { href: "/settings/billing", label: "Billing" },
  { href: "/settings/sales-tax", label: "Sales tax" },
];

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-4">
      <nav aria-label="Settings" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="rounded-full bg-white px-3 py-1.5 text-sm text-zinc-700 ring-1 ring-zinc-300 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
