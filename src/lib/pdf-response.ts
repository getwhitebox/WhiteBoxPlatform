/** Sends a stored PDF to the browser. */
export function pdfResponse(doc: { title: string; signedPdf: Uint8Array | null } | null) {
  if (!doc?.signedPdf) return new Response("Not found", { status: 404 });
  const name = doc.title.replace(/[^\w -]+/g, "").trim() || "Contract";
  return new Response(Uint8Array.from(doc.signedPdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name} - signed.pdf"`, "cache-control": "private, no-store", "x-robots-tag": "noindex" },
  });
}
