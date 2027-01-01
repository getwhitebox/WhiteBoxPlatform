// Handles the link in password-reset (and similar) emails from Supabase.
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { createSupabaseServer } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const origin = appUrl();
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/";
  // Only allow redirects within this site.
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";

  if (code) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${safeNext}`);
  }

  return NextResponse.redirect(`${origin}/login?error=link-expired`);
}
