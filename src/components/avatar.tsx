// A colored circle with someone's initials, like in a phone's contacts.
const TINTS = [
  "bg-brand text-white",
  "bg-brand-soft text-brand-dark",
  "bg-[#1b5f90] text-white",
  "bg-[#cfeeea] text-[#0f5c55]",
  "bg-[#dfe4fb] text-[#3a429c]",
];
const SIZES = { sm: "h-9 w-9 text-sm", md: "h-11 w-11 text-base", lg: "h-16 w-16 text-2xl" };

export function initials(name: string) {
  const words = name.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

export function Avatar({ name, size = "md" }: { name: string; size?: keyof typeof SIZES }) {
  // The same name always gets the same color.
  const tint = TINTS[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % TINTS.length];
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${SIZES[size]} ${tint}`}>
      {initials(name)}
    </span>
  );
}
