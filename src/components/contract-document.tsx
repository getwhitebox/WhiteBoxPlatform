// Shows contract wording. The page decides what each signing spot looks like.
import { Fragment, type ReactNode } from "react";
import { SIGN_FIELDS, markPath, parseContract, type Mark, type SignKind } from "@/lib/contract-text";

export function ContractDocument({ body, renderSign }: { body: string; renderSign?: (f: { id: number; kind: SignKind }) => ReactNode }) {
  const { blocks } = parseContract(body);
  const spot = (kind: SignKind) => (
    <span className="mx-0.5 inline-block rounded border border-dashed border-sky-500 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-950 dark:text-sky-200">{SIGN_FIELDS[kind]}</span>
  );
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-zinc-800 dark:text-zinc-200">
      {blocks.map((b, i) => {
        const inner = b.inline.map((n, j) => (
          <Fragment key={j}>{n.type === "sign" ? (renderSign?.(n) ?? spot(n.kind)) : n.bold ? <strong className="font-semibold text-zinc-900 dark:text-zinc-50">{n.text}</strong> : n.text}</Fragment>
        ));
        if (b.type === "heading") return <h2 key={i} className="pt-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">{inner}</h2>;
        if (b.type === "bullet")
          return (
            <div key={i} className="flex gap-2 pl-3">
              <span aria-hidden>•</span>
              <div className="min-w-0 flex-1 break-words">{inner}</div>
            </div>
          );
        return <div key={i} className="break-words whitespace-pre-line">{inner}</div>;
      })}
    </div>
  );
}

/** A drawn or typed signature, in ink blue (light blue on dark screens). */
export function MarkView({ mark, height, label }: { mark: Mark; height: number; label: string }) {
  if ("typed" in mark) {
    return (
      <span role="img" aria-label={label} className="inline-block align-middle whitespace-nowrap text-blue-900 italic dark:text-sky-200" style={{ fontFamily: '"Segoe Script","Snell Roundhand","Brush Script MT",cursive', fontSize: height * 0.6, lineHeight: `${height}px` }}>
        {mark.typed}
      </span>
    );
  }
  const m = markPath(mark.strokes);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${m.width} ${m.height}`} height={height} className="inline-block max-w-full align-middle text-blue-900 dark:text-sky-200" fill="none" stroke="currentColor" strokeWidth={Math.max(2, (m.height / height) * 1.8)} strokeLinecap="round" strokeLinejoin="round">
      {m.paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
