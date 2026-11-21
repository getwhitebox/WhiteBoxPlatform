// Supabase client for the browser. Uses the signed-in person's own login,
// so storage rules (company folders) apply. Never holds a secret key.
import { createBrowserClient } from "@supabase/ssr";

export function createSupabaseBrowser() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}

export const PHOTO_BUCKET = "container-photos";
