"use server";
import { headers } from "next/headers";
import { after } from "next/server";
import { recordView, sendSignedCopies, signContract, type SignInput, type Visitor } from "@/server/public-contracts";

async function visitor(): Promise<Visitor> {
  const h = await headers();
  // Part of the signing record. Render sits behind Cloudflare, which sets the
  // first one itself; a visitor could make up "x-real-ip" there, so skip it.
  const ip = (process.env.RENDER ? h.get("cf-connecting-ip") : h.get("x-real-ip")) ?? h.get("x-forwarded-for")?.split(",")[0];
  return { ip: ip?.trim().slice(0, 60) || null, userAgent: h.get("user-agent")?.slice(0, 300) ?? null };
}

export async function viewedAction(token: string) {
  try {
    await recordView(String(token), await visitor());
  } catch (e) {
    console.error("Couldn't record a contract view:", e);
  }
}

export async function signAction(token: string, input: SignInput): Promise<{ error?: string }> {
  try {
    const id = await signContract(String(token), input, await visitor());
    // The signer doesn't wait for the emails.
    after(() => sendSignedCopies(id));
    return {};
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (/^(Please|This contract|This link)/.test(message)) return { error: message };
    console.error("Signing failed:", e);
    return { error: "Sorry, that didn't go through. Nothing was signed. Please try again in a minute." };
  }
}
