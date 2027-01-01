// Shown next to "send" buttons on the test site, where links can't leave this computer.
import { linksAreLocal } from "@/lib/app-url";

export function LocalLinkNote({ children }: { children: string }) {
  if (!linksAreLocal()) return null;
  return (
    <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <strong>This is the test site.</strong> {children}
    </p>
  );
}
