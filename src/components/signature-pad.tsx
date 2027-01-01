"use client";
// A box to draw a signature or initials with a finger, pen or mouse. Keeps the
// pen strokes themselves (not a picture), so they stay sharp at any size.
import { useRef, useState, type PointerEvent } from "react";
import { MIN_INK, PAD, inkLength, type Mark } from "@/lib/contract-text";
import { btn } from "@/components/ui";
import { fieldClass } from "@/components/form-fields";

const path = (s: number[]) => (s.length === 2 ? `M${s[0]} ${s[1]}h0.5` : s.reduce((d, v, i) => d + (i % 2 ? ` ${v}` : `${i ? "L" : "M"}${v}`), ""));

export function SignaturePad({ label, name, onChange }: { label: string; name: string; onChange: (mark: Mark | null) => void }) {
  const [strokes, setStrokes] = useState<number[][]>([]);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const drawing = useRef<number[] | null>(null);

  const point = (e: PointerEvent<SVGSVGElement> | globalThis.PointerEvent, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const clamp = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)) * 10) / 10;
    return [clamp(((e.clientX - r.left) / r.width) * PAD.width, PAD.width), clamp(((e.clientY - r.top) / r.height) * PAD.height, PAD.height)];
  };
  const report = (s: number[][]) => onChange(inkLength(s) >= MIN_INK ? { strokes: s } : null);
  const change = (s: number[][]) => {
    setStrokes(s);
    report(s);
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = point(e, e.currentTarget);
    setStrokes([...strokes, drawing.current]);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const cur = drawing.current;
    if (!cur) return;
    const el = e.currentTarget;
    const native = e.nativeEvent;
    // Browsers bundle fast movements; unbundle them for a smooth line.
    const all = native.getCoalescedEvents?.() ?? [];
    for (const p of all.length ? all : [native]) {
      const [x, y] = point(p, el);
      if (Math.hypot(x - cur.at(-2)!, y - cur.at(-1)!) >= 1.5) cur.push(x, y);
    }
    setStrokes((s) => [...s.slice(0, -1), [...cur]]);
  };
  const up = () => {
    const cur = drawing.current;
    if (!cur) return;
    drawing.current = null;
    change([...strokes.slice(0, -1), cur]);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{label}</span>
        <button
          type="button"
          className={btn.link}
          onClick={() => {
            const next = !typing;
            setTyping(next);
            if (next) onChange(typed.trim() ? { typed: typed.trim() } : null);
            else report(strokes);
          }}
        >
          {typing ? "Draw it instead" : "Can't draw? Type it"}
        </button>
      </div>
      {typing ? (
        <input
          aria-label={`${label} (typed)`}
          name={name}
          value={typed}
          maxLength={80}
          autoComplete="off"
          className={fieldClass}
          style={{ fontFamily: '"Segoe Script","Snell Roundhand","Brush Script MT",cursive', fontSize: 24 }}
          onChange={(e) => {
            setTyped(e.target.value);
            onChange(e.target.value.trim() ? { typed: e.target.value.trim() } : null);
          }}
        />
      ) : (
        <>
          <svg
            viewBox={`0 0 ${PAD.width} ${PAD.height}`}
            role="img"
            aria-label={`${label}: draw here`}
            data-pad={name}
            className="block w-full cursor-crosshair touch-none rounded-lg border-2 border-dashed border-zinc-300 bg-white text-blue-900 select-none"
            style={{ aspectRatio: `${PAD.width} / ${PAD.height}` }}
            fill="none"
            stroke="currentColor"
            strokeWidth={3.2}
            strokeLinecap="round"
            strokeLinejoin="round"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            <path d={`M40 ${PAD.height - 45}H${PAD.width - 40}`} className="text-zinc-300" stroke="currentColor" strokeWidth={1.5} />
            {strokes.length === 0 && (
              <text x={PAD.width / 2} y={PAD.height / 2} textAnchor="middle" fill="#a1a1aa" stroke="none" fontSize={22}>
                Draw here with your finger or mouse
              </text>
            )}
            {strokes.map((s, i) => (
              <path key={i} d={path(s)} />
            ))}
          </svg>
          <div className="flex gap-2">
            <button type="button" className={btn.secondary} disabled={!strokes.length} onClick={() => change(strokes.slice(0, -1))}>
              Undo
            </button>
            <button type="button" className={btn.secondary} disabled={!strokes.length} onClick={() => change([])}>
              Clear
            </button>
          </div>
        </>
      )}
    </div>
  );
}
