"use client";
import { useLinkStatus } from "next/link";

/** Put inside a <Link>: shows a small bar while the next page loads. The link needs "relative". */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden="true" className={`absolute inset-x-2 bottom-0.5 h-1 rounded-full bg-current ${pending ? "animate-pulse" : "opacity-0"}`} />;
}
