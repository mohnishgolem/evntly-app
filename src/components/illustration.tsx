import { cn } from "@/lib/utils";

// Evntly's own 3D illustrations (Dec 2026): realistic miniature renders,
// each object in its own vivid real-world colour (blue, green, red, purple,
// turquoise, gold, navy, pink, sky, orange, violet, emerald). Transparent
// WebP, 320px square.
export const ILLUSTRATIONS = {
  "my-events": "/images/illustrations/my-events.webp",
  bookings: "/images/illustrations/bookings.webp",
  saved: "/images/illustrations/saved.webp",
  messages: "/images/illustrations/messages.webp",
  "list-business": "/images/illustrations/list-business.webp",
  "empty-events": "/images/illustrations/empty-events.webp",
  "empty-quotes": "/images/illustrations/empty-quotes.webp",
  "empty-saved": "/images/illustrations/empty-saved.webp",
  sent: "/images/illustrations/sent.webp",
  leads: "/images/illustrations/leads.webp",
  listing: "/images/illustrations/listing.webp",
  welcome: "/images/illustrations/welcome.webp",
} as const;

export type IllustrationName = keyof typeof ILLUSTRATIONS;

/** Decorative: the text beside it says what it is. */
export function Illustration({ name, className, eager = false }: { name: IllustrationName; className?: string; eager?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small static WebP; next/image adds nothing here
    <img
      src={ILLUSTRATIONS[name]}
      alt=""
      aria-hidden
      width={160}
      height={160}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      className={cn("object-contain select-none drop-shadow-[0_8px_10px_rgba(28,25,23,0.16)]", className)}
    />
  );
}
