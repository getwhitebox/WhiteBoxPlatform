"use client";
// Read → create your signature → tap each marked spot → finish.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ESIGN_CONSENT, parseContract, type Mark, type SignKind } from "@/lib/contract-text";
import { ContractDocument, MarkView } from "@/components/contract-document";
import { SignaturePad } from "@/components/signature-pad";
import { fieldClass } from "@/components/form-fields";
import { btn } from "@/components/ui";
import type { SignInput } from "@/server/public-contracts";

export function SignFlow({ body, today, sign, viewed }: { body: string; today: string; sign: (input: SignInput) => Promise<{ error?: string }>; viewed: () => Promise<void> }) {
  const router = useRouter();
  const { fields } = parseContract(body);
  const spots = fields.filter((f) => f.kind === "signature" || f.kind === "initials");
  const needsInitials = fields.some((f) => f.kind === "initials");

  const [consent, setConsent] = useState(false);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<{ signature: Mark | null; initials: Mark | null }>({ signature: null, initials: null });
  const [mine, setMine] = useState<{ signature: Mark; initials: Mark | null } | null>(null);
  const [placed, setPlaced] = useState<number[]>([]);
  const [error, setError] = useState<string>();
  const [busy, start] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);

  const seen = useRef(false);
  useEffect(() => {
    if (seen.current) return;
    seen.current = true;
    void viewed();
  }, [viewed]);

  const ready = consent && name.trim().length >= 2 && draft.signature && (!needsInitials || draft.initials);
  const left = spots.filter((s) => !placed.includes(s.id));
  const goTo = (id: number) => document.getElementById(`spot-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  const place = (id: number) => {
    if (!mine) return dialog.current?.showModal();
    const now = placed.includes(id) ? placed : [...placed, id];
    setPlaced(now);
    const next = spots.find((s) => !now.includes(s.id));
    if (next) goTo(next.id);
  };

  const spot = ({ id, kind }: { id: number; kind: SignKind }) => {
    if (kind === "date" || kind === "name") {
      const value = kind === "date" ? today : name.trim();
      return <span className={`mx-0.5 inline-block min-w-28 border-b border-zinc-400 px-1 ${mine ? "text-blue-900 dark:text-sky-200" : "text-zinc-600"}`}>{mine ? value : kind === "date" ? "Date" : "Name"}</span>;
    }
    const mark = mine && placed.includes(id) ? (kind === "signature" ? mine.signature : mine.initials) : null;
    const what = kind === "signature" ? "signature" : "initials";
    return (
      <span id={`spot-${id}`} className="mx-0.5 inline-block align-middle">
        {mark ? (
          <button type="button" title="Tap to remove" className="rounded border border-emerald-500 bg-emerald-50 px-2 py-1 dark:bg-emerald-950" onClick={() => setPlaced(placed.filter((p) => p !== id))}>
            <MarkView mark={mark} height={kind === "signature" ? 48 : 28} label={`Your ${what}. Tap to remove.`} />
          </button>
        ) : (
          <button
            type="button"
            className={`rounded border-2 border-amber-500 bg-amber-100 font-semibold text-amber-950 hover:bg-amber-200 ${kind === "signature" ? "px-5 py-3 text-base" : "px-3 py-1.5 text-sm"}`}
            onClick={() => place(id)}
          >
            {kind === "signature" ? "Sign here" : "Initial here"}
          </button>
        )}
      </span>
    );
  };

  return (
    <>
      <ContractDocument body={body} renderSign={spot} />

      <dialog ref={dialog} aria-labelledby="make-signature" className="m-auto max-h-[95dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl backdrop:bg-black/50 dark:bg-zinc-900">
        <div className="space-y-4">
          <h2 id="make-signature" className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            Create your signature
          </h2>
          <label className="block space-y-1 text-sm font-medium text-zinc-900 dark:text-zinc-100">
            <span>Your full legal name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" className={fieldClass} />
          </label>
          <SignaturePad label="Your signature" name="signature" onChange={(signature) => setDraft((d) => ({ ...d, signature }))} />
          {needsInitials && <SignaturePad label="Your initials" name="initials" onChange={(initials) => setDraft((d) => ({ ...d, initials }))} />}
          <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-4 w-4 shrink-0" />
            <span>{ESIGN_CONSENT}</span>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className={btn.primary}
              disabled={!ready}
              onClick={() => {
                setMine({ signature: draft.signature!, initials: draft.initials });
                setError(undefined);
                dialog.current?.close();
                if (left[0]) setTimeout(() => goTo(left[0].id), 50);
              }}
            >
              Use this signature
            </button>
            <button type="button" className={btn.secondary} onClick={() => dialog.current?.close()}>
              Close
            </button>
          </div>
        </div>
      </dialog>

      <div className="sticky bottom-0 -mx-5 mt-8 -mb-5 rounded-b-2xl border-t border-zinc-200 bg-white/95 px-5 py-4 backdrop-blur sm:-mx-8 sm:-mb-8 sm:px-8 dark:border-zinc-800 dark:bg-zinc-900/95">
        {error && (
          <p role="alert" className="mb-2 text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p aria-live="polite" className="text-sm text-zinc-600 dark:text-zinc-400">
            {!mine ? "Read the contract, then create your signature." : left.length ? `${spots.length - left.length} of ${spots.length} spots done` : "All spots done. Finish to sign the contract."}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} className={mine ? btn.secondary : btn.primary} onClick={() => dialog.current?.showModal()}>
              {mine ? "Change signature" : "Create your signature"}
            </button>
            {mine &&
              (left.length ? (
                <button type="button" className={btn.primary} onClick={() => goTo(left[0].id)}>
                  Next spot
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className={btn.primary}
                  onClick={() =>
                    start(async () => {
                      const r = await sign({ consent, name, signature: mine.signature, initials: mine.initials, placed });
                      if (r.error) setError(r.error);
                      else {
                        window.scrollTo(0, 0);
                        router.refresh();
                      }
                    })
                  }
                >
                  {busy ? "Signing…" : "Finish and sign"}
                </button>
              ))}
          </div>
        </div>
      </div>
    </>
  );
}
