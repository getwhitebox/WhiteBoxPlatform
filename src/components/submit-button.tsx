"use client";
// A form's submit button. With "confirm" it first asks, naming what will happen.
// Only use "confirm" for things that can't easily be undone.
import { useRef } from "react";
import { btn } from "@/components/ui";

export function SubmitButton({ label, busyLabel = "Working…", pending, disabled, className = btn.secondary, confirm }: {
  label: string;
  busyLabel?: string;
  pending: boolean;
  disabled?: boolean;
  className?: string;
  confirm?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="submit"
        disabled={pending || disabled}
        className={className}
        onClick={(e) => {
          if (!confirm) return;
          e.preventDefault();
          if (e.currentTarget.form?.reportValidity()) dialog.current?.showModal();
        }}
      >
        {pending ? busyLabel : label}
      </button>
      {confirm && (
        <dialog ref={dialog} aria-label={label} className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white p-5 text-left text-zinc-900 shadow-xl backdrop:bg-black/50 dark:bg-zinc-900 dark:text-zinc-100 dark:ring-1 dark:ring-zinc-700">
          <p className="text-base">{confirm}</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" autoFocus className={btn.secondary} onClick={() => dialog.current?.close()}>
              Go back
            </button>
            <button type="submit" className={className === btn.danger ? btn.dangerSolid : btn.primary} onClick={() => dialog.current?.close()}>
              {label}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
