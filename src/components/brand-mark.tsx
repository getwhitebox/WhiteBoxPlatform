/** The White Box mark (a white box on brand blue), matching getwhitebox.com's icon. */
export function BrandMark({ className = "h-9 w-9 rounded-lg" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={`shrink-0 ${className}`}>
      <rect width="100" height="100" fill="#2378b4" />
      <rect x="8.75" y="26.75" width="82.5" height="46.5" fill="#fff" />
    </svg>
  );
}
