// Short-lived links for viewing private photos. Created with the signed-in
// person's own login, so storage rules decide what they may see.
import "server-only";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PHOTO_BUCKET } from "@/lib/supabase/browser";

/** Returns a map of storage path → viewing link (valid for 1 hour unless told otherwise). */
export async function signedPhotoUrls(paths: string[], seconds = 60 * 60): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (paths.length === 0) return map;
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, seconds);
  if (error || !data) {
    console.error("Couldn't create photo links:", error?.message);
    return map;
  }
  for (const item of data) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}
