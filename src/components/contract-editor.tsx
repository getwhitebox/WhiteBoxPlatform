"use client";
// Contract wording with buttons for the special marks and a live preview.
import { useRef, useState } from "react";
import { MERGE_FIELDS, SIGN_FIELDS, contractProblems } from "@/lib/contract-text";
import { ContractDocument } from "@/components/contract-document";
import { fieldClass } from "@/components/form-fields";

const chip = "rounded-full bg-white px-2.5 py-1 text-xs text-zinc-700 ring-1 ring-zinc-300 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700 dark:hover:bg-zinc-800";

export function ContractEditor({ initial, stage, error }: { initial: string; stage: "template" | "send"; error?: string[] }) {
  const [body, setBody] = useState(initial);
  const box = useRef<HTMLTextAreaElement>(null);
  const problems = body.trim() ? contractProblems(body, stage) : [];

  const insert = (text: string) => {
    const el = box.current;
    const at = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? at;
    setBody(body.slice(0, at) + text + body.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2 text-xs text-zinc-600 dark:text-zinc-400">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-medium">The customer fills in:</span>
          {Object.entries(SIGN_FIELDS).map(([k, label]) => (
            <button key={k} type="button" className={chip} onClick={() => insert(`[[${k}]]`)}>
              {label}
            </button>
          ))}
        </div>
        {stage === "template" && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-medium">The app fills in:</span>
            {Object.entries(MERGE_FIELDS).map(([k, label]) => (
              <button key={k} type="button" className={chip} onClick={() => insert(`{{${k}}}`)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <p>
          Start a line with <code># </code> for a heading or <code>- </code> for a bullet, and put <code>**stars**</code> around words to make them bold.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="contract-body" className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
            Wording
          </label>
          <textarea id="contract-body" ref={box} name="body" value={body} onChange={(e) => setBody(e.target.value)} className={`${fieldClass} h-[32rem] font-mono text-xs leading-relaxed`} />
          {error?.map((e) => (
            <p key={e} className="text-xs text-red-700 dark:text-red-300">
              {e}
            </p>
          ))}
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">What the customer sees</p>
          <div className="h-[32rem] overflow-y-auto rounded-lg bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-950 dark:ring-zinc-800">
            <ContractDocument body={body} />
          </div>
        </div>
      </div>
      {problems.map((p) => (
        <p key={p} className="text-sm text-amber-800 dark:text-amber-200">
          {p}
        </p>
      ))}
    </div>
  );
}
