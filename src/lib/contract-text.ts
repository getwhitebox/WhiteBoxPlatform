// =============================================================================
// Contract wording: a few simple marks in plain text, shared by the editor, the
// customer's signing page and the signed PDF, so all three always agree.
//
//   # Heading            - bullet            **bold**
//   {{monthly_rate}}     filled in when a contract is made
//   [[initials]]  [[signature]]  [[date]]  [[name]]   filled in by the signer
// =============================================================================

export const MERGE_FIELDS = {
  customer_name: "Customer name",
  customer_address: "Customer address",
  customer_phone: "Customer phone",
  customer_email: "Customer email",
  site_address: "Job site address",
  boxes: "Box numbers",
  start_date: "Start date",
  rent: "Rent",
  delivery_fee: "Delivery fee",
  redelivery_fee: "Redelivery fee",
  pickup_fee: "Pickup fee",
  company_name: "Our company name",
  company_phone: "Our phone",
  today: "Today's date",
} as const;
export type MergeField = keyof typeof MERGE_FIELDS;

export const SIGN_FIELDS = { initials: "Initials", signature: "Signature", date: "Date signed", name: "Printed name" } as const;
export type SignKind = keyof typeof SIGN_FIELDS;

export type Inline = { type: "text"; text: string; bold: boolean } | { type: "sign"; kind: SignKind; id: number };
export type Block = { type: "heading" | "paragraph" | "bullet"; inline: Inline[] };

const TOKEN = /\[\[\s*([a-z_]+)\s*\]\]|\*\*/gi;

export function parseContract(body: string): { blocks: Block[]; fields: { id: number; kind: SignKind }[] } {
  const fields: { id: number; kind: SignKind }[] = [];
  const inline = (text: string): Inline[] => {
    const out: Inline[] = [];
    let bold = false;
    let at = 0;
    const push = (t: string) => t && out.push({ type: "text", text: t, bold });
    for (const m of text.matchAll(TOKEN)) {
      const kind = m[1]?.toLowerCase();
      if (kind && !(kind in SIGN_FIELDS)) continue; // unknown mark: stays visible as text
      push(text.slice(at, m.index));
      at = m.index + m[0].length;
      if (kind) {
        const f = { id: fields.length, kind: kind as SignKind };
        fields.push(f);
        out.push({ type: "sign", ...f });
      } else bold = !bold;
    }
    push(text.slice(at));
    return out;
  };

  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "paragraph", inline: inline(para.join("\n")) });
    para = [];
  };
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    const bullet = line.match(/^[-•*]\s+(.+)$/);
    if (!line || heading || bullet) flush();
    if (heading) blocks.push({ type: "heading", inline: inline(heading[1]) });
    else if (bullet) blocks.push({ type: "bullet", inline: inline(bullet[1]) });
    else if (line) para.push(line);
  }
  flush();
  return { blocks, fields };
}

const MERGE = /\{\{\s*([a-z_]+)\s*\}\}/gi;

/** Fills in the {{details}} we know; the rest stay as they are. */
export function fillContract(body: string, values: Partial<Record<MergeField, string | null>>) {
  // Values can't add marks of their own (a customer named "[[signature]]").
  const plain = (v: string) => v.replace(/\[\[|\]\]|\{\{|\}\}|\*\*/g, "").replace(/\s+/g, " ").trim();
  return body.replace(MERGE, (whole, key: string) => {
    const v = values[key.toLowerCase() as MergeField];
    return v ? plain(v) : whole;
  });
}

/** Problems that would stop a contract from being sent (or a template from working). */
export function contractProblems(body: string, stage: "template" | "send"): string[] {
  const problems: string[] = [];
  const merge = [...body.matchAll(MERGE)].map((m) => m[1].toLowerCase());
  const unknown = [...new Set(merge.filter((k) => !(k in MERGE_FIELDS)))];
  if (unknown.length) problems.push(`Unknown detail: ${unknown.map((k) => `{{${k}}}`).join(", ")}.`);
  const badSign = [...new Set([...body.matchAll(/\[\[\s*([^\]]*?)\s*\]\]/g)].map((m) => m[1]).filter((k) => !(k.toLowerCase() in SIGN_FIELDS)))];
  if (badSign.length) problems.push(`Unknown signing spot: ${badSign.map((k) => `[[${k}]]`).join(", ")}.`);
  if (stage === "send") {
    const missing = [...new Set(merge.filter((k) => k in MERGE_FIELDS))];
    if (missing.length) problems.push(`Still to fill in: ${missing.map((k) => MERGE_FIELDS[k as MergeField]).join(", ")}.`);
  }
  if (!parseContract(body).fields.some((f) => f.kind === "signature")) problems.push("The contract needs at least one [[signature]] spot.");
  return problems;
}

// --------------------------------------------------------------- signatures ---

/** The pad's drawing area. Strokes are saved in these units, so they scale cleanly. */
export const PAD = { width: 600, height: 200 };

/** The signer's own mark: pen strokes [[x, y, x, y, …], …], or a typed name. */
export type Mark = { strokes: number[][] } | { typed: string };

/** Length of all the lines drawn – a dot or tiny slip isn't a signature. */
export function inkLength(strokes: number[][]) {
  let total = 0;
  for (const s of strokes) for (let i = 2; i < s.length; i += 2) total += Math.hypot(s[i] - s[i - 2], s[i + 1] - s[i - 1]);
  return total;
}
export const MIN_INK = 60;

/** Checks a mark sent by the browser. Returns a clean copy, or null. */
export function checkMark(raw: unknown): Mark | null {
  if (!raw || typeof raw !== "object") return null;
  const { typed, strokes } = raw as { typed?: unknown; strokes?: unknown };
  if (typeof typed === "string") {
    const t = typed.replace(/\s+/g, " ").trim();
    return t.length >= 1 && t.length <= 80 ? { typed: t } : null;
  }
  if (!Array.isArray(strokes) || strokes.length === 0 || strokes.length > 200) return null;
  let points = 0;
  const clean: number[][] = [];
  for (const s of strokes) {
    if (!Array.isArray(s) || s.length < 2 || s.length % 2) return null;
    points += s.length / 2;
    if (points > 6000) return null;
    const c: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const max = i % 2 ? PAD.height : PAD.width;
      if (typeof s[i] !== "number" || !Number.isFinite(s[i]) || s[i] < -5 || s[i] > max + 5) return null;
      c.push(Math.round(s[i] * 10) / 10);
    }
    clean.push(c);
  }
  return inkLength(clean) >= MIN_INK ? { strokes: clean } : null;
}

/** The drawing cropped to its ink: smooth SVG paths and the box around them. */
export function markPath(strokes: number[][]) {
  const xs = strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0));
  const ys = strokes.flatMap((s) => s.filter((_, i) => i % 2 === 1));
  const pad = 4;
  const x0 = Math.min(...xs) - pad;
  const y0 = Math.min(...ys) - pad;
  const n = (v: number) => Math.round(v * 10) / 10;
  const paths = strokes.map((s) => {
    const p = (i: number) => [n(s[i * 2] - x0), n(s[i * 2 + 1] - y0)] as const;
    const count = s.length / 2;
    const [fx, fy] = p(0);
    if (count === 1) return `M${fx} ${fy}L${n(fx + 0.5)} ${fy}`;
    let d = `M${fx} ${fy}`;
    // Curves through the middles of the points: looks like ink, not zigzags.
    for (let i = 1; i < count - 1; i++) {
      const [x, y] = p(i);
      const [nx, ny] = p(i + 1);
      d += `Q${x} ${y} ${n((x + nx) / 2)} ${n((y + ny) / 2)}`;
    }
    const [lx, ly] = p(count - 1);
    return `${d}L${lx} ${ly}`;
  });
  return { paths, width: n(Math.max(...xs) - x0 + pad), height: n(Math.max(...ys) - y0 + pad) };
}

/** What the customer agrees to before signing electronically. */
export const ESIGN_CONSENT =
  "I agree to use electronic records and signatures for this contract. I understand my electronic signature has the same legal effect as one on paper. I can ask for a paper copy, or choose to sign on paper instead, by contacting the company before I sign. I can open and save this document on this device.";
