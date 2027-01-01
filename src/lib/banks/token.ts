// Scrambles the bank access key before it is saved (AES-256-GCM), so a copy of
// the database alone can't be used to read bank data.
//   BANK_TOKEN_KEY – any long random value; server setting only. If it is lost,
//   each bank has to be connected again.
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const tokenKeyConfigured = () => (process.env.BANK_TOKEN_KEY ?? "").length >= 32;

function key() {
  if (!tokenKeyConfigured()) throw new Error("The bank connection isn't set up yet.");
  return createHash("sha256").update(process.env.BANK_TOKEN_KEY!).digest();
}

/** `owner` (the company id) is tied in: a copied value won't open for another company. */
export function sealToken(token: string, owner: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(owner));
  const data = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return ["v1", iv, c.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function openToken(sealed: string, owner: string): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1") throw new Error("The saved bank connection can't be read.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(owner));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
