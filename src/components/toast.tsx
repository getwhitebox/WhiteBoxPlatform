"use client";
// A short "it worked" message after saving. Pages show it when they are opened
// with ?done=<key>, and the key is then removed from the address.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { Icon } from "@/components/icon";

const MESSAGES: Record<string, string> = {
  customer: "Customer saved",
  site: "Job site saved",
  "to-boxes": "Customer saved. Now choose a box.",
  reserved: "Box reserved",
  booked: "All set! The delivery is on the schedule.",
  contract: "Contract created. Next, send it to be signed.",
  invoice: "Invoice created",
};

export function Toast() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const message = MESSAGES[params.get("done") ?? ""];
  const rest = new URLSearchParams([...params].filter(([k]) => k !== "done")).toString();
  const clean = rest ? `${pathname}?${rest}` : pathname;

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => router.replace(clean, { scroll: false }), 5000);
    return () => clearTimeout(timer);
  }, [message, clean, router]);

  // The live region is always there, so screen readers announce what appears in it.
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 top-20 z-30 flex justify-center">
      {message && (
        <p className="toast flex items-center gap-2 rounded-full bg-brand-dark px-5 py-3 text-sm font-semibold text-white shadow-lg">
          <Icon name="check" />
          {message}
        </p>
      )}
    </div>
  );
}
