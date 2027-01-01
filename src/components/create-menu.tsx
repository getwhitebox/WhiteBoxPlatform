"use client";
// The round "+" at the top of every page: start something new from anywhere.
import Link from "next/link";
import { useRef } from "react";
import { Icon, type IconName } from "@/components/icon";
import { btn } from "@/components/ui";

const CHOICES: { href: string; icon: IconName; label: string; hint: string }[] = [
  { href: "/customers/new", icon: "people", label: "New customer", hint: "Then choose their box and delivery day" },
  { href: "/customers?for=booking", icon: "box", label: "New booking", hint: "For a customer you already have" },
  { href: "/customers?for=contract", icon: "pen", label: "New contract", hint: "Send it to be signed online" },
  { href: "/customers?for=invoice", icon: "invoice", label: "New invoice", hint: "One-off charges, like cleaning or damage" },
];

export function CreateMenu() {
  const menu = useRef<HTMLDialogElement>(null);
  const close = () => menu.current?.close();
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => menu.current?.showModal()}
        className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-brand text-sm font-semibold text-white hover:bg-brand-dark md:h-10 md:px-4"
      >
        <Icon name="plus" />
        <span className="sr-only md:not-sr-only">New</span>
      </button>
      <dialog
        ref={menu}
        aria-label="Start something new"
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="mx-0 mt-auto mb-0 w-full max-w-none rounded-t-3xl bg-white p-0 text-zinc-900 backdrop:bg-black/50 md:m-auto md:max-w-md md:rounded-3xl dark:bg-zinc-900 dark:text-zinc-100"
      >
        <div className="space-y-1 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <h2 className="px-2 pb-1 text-lg font-semibold">What would you like to do?</h2>
          {CHOICES.map((c) => (
            <Link key={c.href} href={c.href} onClick={close} className="flex min-h-16 items-center gap-3 rounded-2xl px-2 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-dark">
                <Icon name={c.icon} />
              </span>
              <span>
                <span className="block text-base font-semibold">{c.label}</span>
                <span className="block text-sm text-zinc-600 dark:text-zinc-400">{c.hint}</span>
              </span>
            </Link>
          ))}
          <button type="button" onClick={close} className={`${btn.secondary} mt-2 w-full`}>
            Close
          </button>
        </div>
      </dialog>
    </>
  );
}
