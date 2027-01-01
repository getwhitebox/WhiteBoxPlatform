// The signed contract as a PDF: the wording with the signer's own marks in
// place, followed by the signing record. Made once, at signing, then stored.
import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { ESIGN_CONSENT, markPath, parseContract, type Inline, type Mark } from "@/lib/contract-text";

const PAGE = { w: 612, h: 792, margin: 60 };
const SIZE = 10.5;
const LEAD = 15;
const INK = rgb(0.06, 0.13, 0.42);
const BLACK = rgb(0.1, 0.1, 0.12);
const GRAY = rgb(0.45, 0.45, 0.5);

export type SignedContract = {
  title: string;
  body: string;
  brand: string;
  signerName: string;
  signature: Mark;
  initials: Mark | null;
  dateText: string;
  record: [string, string][];
};

type Piece = { width: number; height: number; space?: boolean; draw: (page: PDFPage, x: number, y: number) => void };

export async function contractPdf(c: SignedContract): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(c.title);
  pdf.setProducer(c.brand);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const script = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  // The built-in PDF fonts only have Western letters; anything else shows as "?".
  const known = new Set(regular.getCharacterSet());
  const safe = (s: string) => [...s.normalize("NFC")].map((ch) => (known.has(ch.codePointAt(0)!) ? ch : /\s/.test(ch) ? " " : "?")).join("");

  let page = pdf.addPage([PAGE.w, PAGE.h]);
  let y = PAGE.h - PAGE.margin;
  const room = (h: number) => {
    if (y - h < PAGE.margin) {
      page = pdf.addPage([PAGE.w, PAGE.h]);
      y = PAGE.h - PAGE.margin;
    }
  };

  const textPiece = (t: string, font: PDFFont, size: number, color = BLACK): Piece => ({
    width: font.widthOfTextAtSize(t, size),
    height: size * 1.4,
    draw: (p, x, base) => p.drawText(t, { x, y: base, size, font, color }),
  });
  const words = (t: string, font: PDFFont, size: number, color = BLACK): (Piece | "newline")[] =>
    safe(t.replace(/\n/g, "\u0001")).length === 0
      ? []
      : t.split(/(\s+)/).filter(Boolean).flatMap((w): (Piece | "newline")[] =>
          /^\s+$/.test(w) ? (w.includes("\n") ? ["newline"] : [{ ...textPiece(" ", font, size, color), space: true }]) : splitLong(safe(w), font, size).map((part) => textPiece(part, font, size, color)),
        );
  const splitLong = (w: string, font: PDFFont, size: number) => {
    const max = PAGE.w - PAGE.margin * 2 - 20;
    const parts: string[] = [];
    let cur = "";
    for (const ch of w) {
      if (cur && font.widthOfTextAtSize(cur + ch, size) > max) {
        parts.push(cur);
        cur = "";
      }
      cur += ch;
    }
    return cur ? [...parts, cur] : parts;
  };
  const markPiece = (mark: Mark, maxW: number, maxH: number): Piece => {
    if ("typed" in mark) {
      const t = safe(mark.typed);
      const size = Math.min(maxH * 0.75, (maxW / script.widthOfTextAtSize(t, 1)) || maxH);
      return { ...textPiece(t, script, size, INK), height: maxH };
    }
    const m = markPath(mark.strokes);
    const scale = Math.min(maxW / m.width, maxH / m.height);
    return {
      width: m.width * scale,
      height: maxH,
      draw: (p, x, base) => m.paths.forEach((d) => p.drawSvgPath(d, { x, y: base - 4 + m.height * scale, scale, borderColor: INK, borderWidth: 1.3 / scale })),
    };
  };
  const signPiece = (kind: Extract<Inline, { type: "sign" }>["kind"]): Piece => {
    if (kind === "signature") return markPiece(c.signature, 200, 46);
    if (kind === "initials") return c.initials ? markPiece(c.initials, 60, 24) : textPiece("", regular, SIZE);
    return textPiece(safe(kind === "date" ? c.dateText : c.signerName), regular, SIZE, INK);
  };

  /** Lays pieces out on lines, making room for tall ones such as signatures. */
  const flow = (pieces: (Piece | "newline")[], indent = 0, bullet = false) => {
    const max = PAGE.w - PAGE.margin * 2 - indent;
    let line: Piece[] = [];
    let width = 0;
    let first = true;
    const flush = () => {
      while (line.at(-1)?.space) width -= line.pop()!.width;
      const h = Math.max(LEAD, ...line.map((p) => p.height));
      room(h);
      y -= h;
      let x = PAGE.margin + indent;
      if (bullet && first) page.drawText("•", { x: x - 12, y: y + 3, size: SIZE, font: regular, color: BLACK });
      for (const p of line) {
        p.draw(page, x, y + 3);
        x += p.width;
      }
      line = [];
      width = 0;
      first = false;
    };
    for (const p of pieces) {
      if (p === "newline") {
        flush();
        continue;
      }
      if (width + p.width > max && line.length) flush();
      if (p.space && !line.length) continue;
      line.push(p);
      width += p.width;
    }
    if (line.length) flush();
  };

  flow(words(c.brand, regular, 10, GRAY));
  y -= 2;
  flow(words(c.title, bold, 17));
  y -= 10;
  for (const b of parseContract(c.body).blocks) {
    const heading = b.type === "heading";
    if (heading) {
      y -= 6;
      room(60); // keep a heading with the text after it
    }
    flow(
      b.inline.flatMap((i): (Piece | "newline")[] => (i.type === "sign" ? [signPiece(i.kind)] : words(i.text, i.bold || heading ? bold : regular, heading ? 12 : SIZE))),
      b.type === "bullet" ? 18 : 0,
      b.type === "bullet",
    );
    y -= b.type === "bullet" ? 2 : 7;
  }

  // The signing record starts on its own page.
  page = pdf.addPage([PAGE.w, PAGE.h]);
  y = PAGE.h - PAGE.margin;
  flow(words("Signing record", bold, 15));
  y -= 8;
  for (const [label, value] of c.record) {
    flow(words(label, bold, 9, GRAY));
    flow(words(value, regular, 10));
    y -= 5;
  }
  y -= 4;
  flow(words("Signature created by the signer", bold, 9, GRAY));
  flow([markPiece(c.signature, 260, 70)]);
  if (c.initials) {
    y -= 5;
    flow(words("Initials created by the signer", bold, 9, GRAY));
    flow([markPiece(c.initials, 120, 44)]);
  }
  y -= 8;
  flow(words("The signer agreed to this before signing", bold, 9, GRAY));
  flow(words(ESIGN_CONSENT, regular, 9));

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const t = safe(`${c.title} · Page ${i + 1} of ${pages.length}`);
    p.drawText(t, { x: PAGE.margin, y: 32, size: 8, font: regular, color: GRAY });
  });
  return pdf.save();
}
