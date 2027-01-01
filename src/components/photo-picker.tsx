"use client";
// Pick or take photos, shrink them in the browser, and upload them straight
// to the private photo storage. The form then receives the stored paths.
import { useEffect, useState } from "react";
import { createSupabaseBrowser, PHOTO_BUCKET } from "@/lib/supabase/browser";
import { btn } from "@/components/ui";

const MAX_PHOTOS = 10;
const MAX_SIDE = 1600; // pixels on the longest side
const QUALITY = 0.82;

type Uploaded = { path: string; size: number; preview: string };

/** Shrink an image to at most MAX_SIDE pixels and convert it to JPEG. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't process photo"))), "image/jpeg", QUALITY),
  );
}

export function PhotoPicker({ companyId, containerId, folder, name = "photo", onBusyChange, hint }: {
  companyId: string;
  /** Photos go in <companyId>/<containerId>/ … */
  containerId?: string;
  /** … or in <companyId>/<folder>/ (e.g. "jobs/<jobId>"). */
  folder?: string;
  /** Replaces the usual small print under the button. */
  hint?: string;
  /** Told when uploads start/finish, so the form can wait before saving. */
  onBusyChange?: (busy: boolean) => void;
  /** Form field name; each uploaded photo adds one value "path|size". */
  name?: string;
}) {
  const [photos, setPhotos] = useState<Uploaded[]>([]);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => onBusyChange?.(busy > 0), [busy, onBusyChange]);

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    const room = MAX_PHOTOS - photos.length;
    const chosen = Array.from(files).slice(0, room);
    if (files.length > room) setError(`Up to ${MAX_PHOTOS} photos at a time.`);
    const supabase = createSupabaseBrowser();

    for (const file of chosen) {
      setBusy((n) => n + 1);
      try {
        const blob = await shrink(file);
        const path = `${companyId}/${folder ?? containerId}/${crypto.randomUUID()}.jpg`;
        const { error: upErr } = await supabase.storage
          .from(PHOTO_BUCKET)
          .upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (upErr) throw new Error(upErr.message);
        setPhotos((p) => [...p, { path, size: blob.size, preview: URL.createObjectURL(blob) }]);
      } catch (e) {
        setError(
          `“${file.name}” couldn't be added${e instanceof Error && e.message ? ` (${e.message})` : ""}. Try a JPEG or PNG photo.`,
        );
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  return (
    <div className="space-y-2">
      {photos.map((p) => (
        <input key={p.path} type="hidden" name={name} value={`${p.path}|${p.size}`} />
      ))}
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <li key={p.path} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.preview} alt="Photo to attach" className="h-20 w-20 rounded-lg object-cover ring-1 ring-zinc-300" />
              <button
                type="button"
                onClick={() => setPhotos((all) => all.filter((x) => x.path !== p.path))}
                className="absolute -right-1 -top-1 rounded-full bg-brand px-1.5 text-xs text-white"
                aria-label="Don't attach this photo"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {photos.length < MAX_PHOTOS && (
        <label className={`${btn.secondary} cursor-pointer`}>
          📷 {photos.length ? "Add more photos" : "Add photos"}
          <input
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(e) => {
              void onFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {busy > 0 && <p className="text-sm text-zinc-600 dark:text-zinc-400">Uploading {busy} photo{busy > 1 ? "s" : ""}…</p>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        {hint ?? "On a phone this opens the camera or your photos. Photos are shrunk before uploading and stored privately."}
      </p>
    </div>
  );
}
