// The customer's contract: read and sign. Reached only through the secret link
// in the email. No login; shows only this one contract.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatPhone } from "@/lib/format";
import { getPublicContract } from "@/server/public-contracts";
import { btn } from "@/components/ui";
import { signAction, viewedAction } from "./actions";
import { SignFlow } from "./sign-flow";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Contract", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function SignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await getPublicContract(token);
  if (!c) notFound();
  const contact = [c.phone ? `call ${formatPhone(c.phone)}` : null, c.email ? `email ${c.email}` : null].filter(Boolean).join(" or ");

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-3 py-6 sm:px-4 sm:py-12">
      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-zinc-200 sm:p-8 dark:bg-zinc-900 dark:ring-zinc-800">
        <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">{c.brand}</p>
        <h1 className="mt-1 text-2xl font-semibold text-zinc-900 dark:text-zinc-50">{c.title}</h1>
        <p className="mt-1 mb-6 text-sm text-zinc-600 dark:text-zinc-400">For {c.customerName}</p>
        {c.state === "OPEN" && <SignFlow body={c.body} today={c.today} sign={signAction.bind(null, token)} viewed={viewedAction.bind(null, token)} />}
        {c.state === "SIGNED" && (
          <div className="space-y-4">
            <p className="rounded-lg bg-emerald-50 px-4 py-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">✓ Signed on {c.signedAt}. Thank you! We&apos;ll also email you a copy.</p>
            <a href={`/sign/${token}/pdf`} className={btn.primary}>
              Open your signed copy (PDF)
            </a>
          </div>
        )}
        {c.state === "EXPIRED" && <p className="text-zinc-700 dark:text-zinc-300">This link has expired. Please contact us and we&apos;ll send you a new one.</p>}
        {c.state === "VOID" && <p className="text-zinc-700 dark:text-zinc-300">This contract was cancelled, so there&apos;s nothing to sign.</p>}
      </div>
      {contact && <p className="mt-4 text-center text-sm text-zinc-600 dark:text-zinc-400">Questions, or rather sign on paper? Please {contact}.</p>}
    </main>
  );
}
