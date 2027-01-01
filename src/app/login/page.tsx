"use client";
import Link from "next/link";
import { useActionState } from "react";
import { signIn, type FormState } from "@/app/auth-actions";
import { AuthCard, buttonClass, FormMessage, inputClass } from "@/components/auth-card";

export default function LoginPage() {
  const [state, action, pending] = useActionState<FormState, FormData>(signIn, {});

  return (
    <AuthCard title="Welcome back" subtitle="Sign in to White Box">
      <form action={action} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor="email" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Email
          </label>
          <input id="email" name="email" type="email" autoComplete="email" required className={inputClass} />
        </div>
        <div className="space-y-1">
          <label htmlFor="password" className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className={inputClass}
          />
        </div>
        <FormMessage error={state.error} />
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        <p className="text-center text-sm">
          <Link href="/forgot-password" className="font-semibold text-brand-dark hover:underline">
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
