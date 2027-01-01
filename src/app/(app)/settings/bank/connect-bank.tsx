"use client";
// Opens Plaid's own window, where the owner signs in to the bank. This app
// only gets a one-time pass back, never the bank password.
import { useState } from "react";
import { btn } from "@/components/ui";
import type { ActionState } from "@/server/forms";
import { connectBankAction, linkTokenAction, syncBankAction } from "./actions";

const SCRIPT = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
type PlaidWindow = Window & {
  Plaid?: { create(o: { token: string; onSuccess(publicToken: string): void; onExit(error: { display_message?: string | null } | null): void }): { open(): void } };
};

function loadPlaid() {
  return new Promise<void>((resolve, reject) => {
    if ((window as PlaidWindow).Plaid) return resolve();
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      reject(new Error("blocked"));
    };
    document.head.append(s);
  });
}

/** With a connectionId: sign in again to a bank that's already connected. */
export function ConnectBank({ connectionId = null, label }: { connectionId?: string | null; label: string }) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<ActionState>({});

  const finish = async (work: Promise<ActionState>) => {
    setBusy(true);
    setState(await work.catch(() => ({ error: "Something went wrong. Please try again." })));
    setBusy(false);
  };

  async function open() {
    setBusy(true);
    setState({});
    try {
      const r = await linkTokenAction(connectionId);
      if (!r.token) return setState(r);
      await loadPlaid();
      (window as PlaidWindow).Plaid!.create({
        token: r.token,
        onSuccess: (publicToken) => void finish(connectionId ? syncBankAction(connectionId) : connectBankAction(publicToken)),
        onExit: (error) => {
          if (error) setState({ error: error.display_message ?? "The bank sign-in didn't finish. Please try again." });
        },
      }).open();
    } catch {
      setState({ error: "The bank sign-in window couldn't open. Check your internet or ad blocker, then try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <button type="button" onClick={open} disabled={busy} className={btn.primary}>
        {busy ? "Working…" : label}
      </button>
      <p role="status" className={`text-sm ${state.error ? "text-red-700" : "text-zinc-600"}`}>{state.error ?? state.message}</p>
    </div>
  );
}
