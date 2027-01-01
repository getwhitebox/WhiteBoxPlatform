// Contract wording, signature checks and the signed PDF (no database needed):
//   npx tsx --conditions=react-server scripts/smoke-contract-text.ts [out.pdf]
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { checkMark, contractProblems, fillContract, markPath, parseContract } from "@/lib/contract-text";
import { contractPdf } from "@/server/contract-pdf";

// Marks
const p = parseContract("# Title\nLine **bold** one\nline two\n\n- item [[initials]]\n\n[[signature]] [[date]] [[name]] [[nope]]");
assert.deepEqual(p.blocks.map((b) => b.type), ["heading", "paragraph", "bullet", "paragraph"]);
assert.deepEqual(p.fields.map((f) => f.kind), ["initials", "signature", "date", "name"]);
assert.deepEqual(p.blocks[1].inline.map((i) => i.type === "text" && [i.text, i.bold]), [["Line ", false], ["bold", true], [" one\nline two", false]]);

// Filling in: customer details can't smuggle in signing spots
assert.equal(fillContract("{{customer_name}} at {{ site_address }}", { customer_name: "Eve [[signature]]", site_address: null }), "Eve signature at {{ site_address }}");
assert.match(contractProblems("{{rent}} [[signature]]", "send").join(), /Rent/);
assert.deepEqual(contractProblems("{{rent}} [[signature]]", "template"), []);
assert.match(contractProblems("no spot", "send").join(), /at least one/);
assert.match(contractProblems("[[sign]] {{foo}} [[signature]]", "template").join(), /sign\]\].*|foo/);

// Signatures: real drawings pass, junk doesn't
const wave = (n: number, h: number) => Array.from({ length: n }, (_, i) => [40 + i * 4, 100 + Math.sin(i / 4) * h]).flat();
const signature = checkMark({ strokes: [wave(110, 55), [120, 150, 420, 140]] })!;
const initials = checkMark({ strokes: [[60, 150, 90, 40, 120, 150], [75, 105, 108, 105], [160, 40, 160, 150, 220, 150]] })!;
assert.ok(signature && initials);
for (const bad of [null, {}, { strokes: [] }, { strokes: [[10, 10]] }, { strokes: [[10, 10, 12, 12]] }, { strokes: [[0, 0, "x", 5]] }, { strokes: [[0, 0, 9999, 5]] }, { strokes: [[0, 0, NaN, 5]] }, { strokes: [wave(7000, 5)] }, { typed: " " }, { typed: "x".repeat(200) }, "hi"])
  assert.equal(checkMark(bad), null, JSON.stringify(bad)?.slice(0, 60));
assert.deepEqual(checkMark({ typed: "  Jane   Doe " }), { typed: "Jane Doe" });
assert.ok("strokes" in signature && markPath(signature.strokes).paths.every((d) => /^[MLQ\d .-]+$/.test(d)));

// The PDF
const body = `White Box Mobile Storage, LLC and Jane Doe – “the customer” – agree to the following.

# 1. Containers and location
Containers: WB007, WB012
Delivered to: 12 Oak St, St George, UT 84770

# 2. Charges
- Rent: $185.00 per month per box
- **Late fee:** a long bullet that needs to wrap onto a second line so we can see that the indent stays lined up under the first word of the text.

${Array.from({ length: 22 }, (_, i) => `# ${i + 3}. Sample section\nThis is filler wording for a layout test only. It is long enough to wrap across the page and to push the contract onto more than one page, so page breaks are checked too.\n\nI have read this section. [[initials]]`).join("\n\n")}

# Signature
[[signature]]

Name: [[name]]
Date: [[date]]`;
async function main() {
  const make = (over = {}) => contractPdf({ title: "Rental and storage agreement", body, brand: "White Box Mobile Storage", signerName: "Jane Zoë 名 Doe", signature, initials, dateText: "Dec 29, 2026", record: [["Signed by", "Jane Doe"], ["Signed", "Dec 29, 2026, 11:30 AM (America/Denver)"], ["IP address", "203.0.113.7"], ["Device", "Mozilla/5.0 ".repeat(15)], ["Fingerprint of the exact wording signed (SHA-256)", "ab".repeat(32)]], ...over });
  const pdf = await make();
  assert.ok((await PDFDocument.load(pdf)).getPageCount() >= 4);
  assert.ok((await make({ signature: { typed: "Jane Doe" }, initials: null, body: "x".repeat(900) + " [[signature]]" })).length > 1000);
  if (process.argv[2]) writeFileSync(process.argv[2], pdf);
  console.log(`All contract text, signature and PDF checks passed (${(pdf.length / 1024).toFixed(0)} KB PDF).`);
}
main();
