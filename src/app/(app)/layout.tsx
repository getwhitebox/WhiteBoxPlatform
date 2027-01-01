// Layout for every logged-in page: header, navigation, company switcher.
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { signOut } from "@/app/auth-actions";
import { AppNav } from "@/components/app-nav";
import { Avatar } from "@/components/avatar";
import { BrandMark } from "@/components/brand-mark";
import { CompanySwitcher } from "@/components/company-switcher";
import { CreateMenu } from "@/components/create-menu";
import { Toast } from "@/components/toast";
import { requireSession } from "@/lib/session";
import { canEditCustomers, canManageSettings } from "@/server/permissions";
import { countUnreadTexts } from "@/server/texts";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const unreadTexts = await countUnreadTexts(session);

  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-100 dark:bg-zinc-950">
      <a href="#main" className="sr-only z-30 rounded-lg bg-white px-4 py-3 font-medium text-zinc-900 focus:not-sr-only focus:absolute focus:top-2 focus:left-2">
        Skip to the page
      </a>
      <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <BrandMark />
            <div className="min-w-0">
              <p className="truncate font-semibold text-zinc-900 dark:text-zinc-50">
                {session.company.brandName}
              </p>
              <p className="truncate text-xs text-zinc-600 dark:text-zinc-400">
                {session.company.organizationName}
              </p>
            </div>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            {session.companies.length > 1 && (
              <CompanySwitcher
                companies={session.companies.map(({ id, name }) => ({ id, name }))}
                currentId={session.company.id}
              />
            )}
            {canEditCustomers(session) && <CreateMenu />}
            <span className="ml-2 hidden items-center gap-2 text-sm font-medium text-zinc-700 lg:flex dark:text-zinc-300">
              <Avatar name={session.fullName ?? session.email} size="sm" />
              {session.fullName ?? session.email}
            </span>
            <Link
              href="/account/security"
              className="hidden min-h-10 items-center rounded-full px-3 text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 md:inline-flex dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              Security
            </Link>
            <form action={signOut} className="hidden md:block">
              <button
                type="submit"
                className="min-h-10 rounded-full px-3 text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>

      <Suspense>
        <Toast />
      </Suspense>

      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 pt-4 pb-28 md:flex-row md:gap-6 md:py-6">
        <aside className="md:w-48 md:shrink-0">
          <AppNav showSettings={canManageSettings(session)} showInvoices={canEditCustomers(session)} unreadTexts={unreadTexts} />
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">{children}</main>
      </div>
    </div>
  );
}
