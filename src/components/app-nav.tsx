"use client";
// Main menu. Computers: grouped list down the left side. Phones: a bar at the
// bottom with the most-used pages, and everything else under "More".
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { signOut } from "@/app/auth-actions";
import { btn } from "@/components/ui";
import { Icon, type IconName } from "@/components/icon";

type Item = { href: string; label: string; icon: IconName; badge?: number };

function Count({ n }: { n?: number }) {
  return n ? (
    <span className="rounded-full bg-red-700 px-1.5 text-xs font-semibold text-white tabular-nums">
      {n}
      <span className="sr-only"> new</span>
    </span>
  ) : null;
}

function Row({ item, active, onNavigate }: { item: Item; active: boolean; onNavigate?: () => void }) {
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={
        "flex min-h-11 items-center gap-3 rounded-full px-4 text-base font-medium md:min-h-10 md:text-sm " +
        (active ? "bg-brand text-white" : "text-zinc-700 hover:bg-brand-soft hover:text-brand-dark dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100")
      }
    >
      <Icon name={item.icon} />
      <span className="flex-1">{item.label}</span>
      <Count n={item.badge} />
    </Link>
  );
}

export function AppNav({ showSettings = false, showInvoices = false, unreadTexts = 0 }: { showSettings?: boolean; showInvoices?: boolean; unreadTexts?: number }) {
  const pathname = usePathname();
  const more = useRef<HTMLDialogElement>(null);
  const closeMore = () => more.current?.close();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href.startsWith("/settings") ? "/settings" : href));

  const home: Item = { href: "/", label: "Home", icon: "home" };
  const schedule: Item = { href: "/schedule", label: "Schedule", icon: "calendar" };
  const customers: Item = { href: "/customers", label: "Customers", icon: "people" };
  const containers: Item = { href: "/containers", label: "Containers", icon: "box" };
  const sites: Item = { href: "/sites", label: "Job sites", icon: "pin" };
  const rentals: Item = { href: "/rentals", label: "Rentals", icon: "key" };
  const office: Item[] = showInvoices
    ? [
        { href: "/contracts", label: "Contracts", icon: "pen" },
        { href: "/invoices", label: "Invoices", icon: "invoice" },
        { href: "/texts", label: "Texts", icon: "chat", badge: unreadTexts },
      ]
    : [];
  const reports: Item[] = showInvoices ? [{ href: "/reports", label: "Reports", icon: "chart" }] : [];
  const settings: Item[] = showSettings ? [{ href: "/settings/categories", label: "Settings", icon: "gear" }] : [];

  // The order follows a booking: customer, job site, contract, invoice, then the boxes.
  const groups: { title?: string; items: Item[] }[] = [
    { items: [home, schedule] },
    { title: "Customers", items: [customers, sites, ...office] },
    { title: "Boxes", items: [containers, rentals] },
    { items: [...reports, ...settings] },
  ];
  const tabs = [home, schedule, customers, containers];
  const rest = [sites, ...office, rentals, ...reports, ...settings];
  const restActive = rest.some((i) => isActive(i.href));

  const tabClass = (active: boolean) =>
    "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium " +
    (active ? "text-brand dark:text-[#7cc0ee]" : "text-zinc-600 dark:text-zinc-400");

  return (
    <>
      <nav aria-label="Main" className="sticky top-22 hidden space-y-4 md:block">
        {groups.map((g, i) =>
          g.items.length === 0 ? null : (
            <div key={i} className="space-y-0.5">
              {g.title && <p className="px-4 pb-1 text-xs font-semibold text-zinc-600 dark:text-zinc-400">{g.title}</p>}
              {g.items.map((item) => <Row key={item.href} item={item} active={isActive(item.href)} />)}
            </div>
          ),
        )}
      </nav>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-zinc-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden dark:border-zinc-800 dark:bg-zinc-900">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={isActive(t.href) ? "page" : undefined} className={tabClass(isActive(t.href))}>
            <Icon name={t.icon} />
            {t.label}
          </Link>
        ))}
        <button type="button" aria-haspopup="dialog" onClick={() => more.current?.showModal()} className={tabClass(restActive)}>
          <span className="relative">
            <Icon name="more" />
            {unreadTexts > 0 && <span className="absolute -top-1 -right-4"><Count n={unreadTexts} /></span>}
          </span>
          More
        </button>
      </nav>

      <dialog
        ref={more}
        aria-label="More pages"
        onClick={(e) => {
          if (e.target === e.currentTarget) more.current?.close();
        }}
        className="mx-0 mt-auto mb-0 w-full max-w-none rounded-t-3xl bg-white p-0 text-zinc-900 backdrop:bg-black/50 md:hidden dark:bg-zinc-900 dark:text-zinc-100"
      >
        <div className="space-y-1 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {rest.map((item) => <Row key={item.href} item={item} active={isActive(item.href)} onNavigate={closeMore} />)}
          <hr className="my-2 border-zinc-200 dark:border-zinc-800" />
          <Row item={{ href: "/account/security", label: "Security", icon: "lock" }} active={false} onNavigate={closeMore} />
          <form action={signOut}>
            <button type="submit" className="min-h-11 w-full rounded-full px-4 text-left text-base font-medium text-zinc-700 dark:text-zinc-300">Sign out</button>
          </form>
          <button type="button" onClick={closeMore} className={`${btn.secondary} w-full`}>
            Close
          </button>
        </div>
      </dialog>
    </>
  );
}
