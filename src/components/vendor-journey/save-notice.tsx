import Link from "next/link";
import { Button } from "@/components/ui/button";

/**
 * Top of the Save screen, after the vendor confirmed their email (often by
 * the email's button, in another browser from the one they started in).
 *
 * A listing we prepared (assisted) is NOT theirs until they press Save here,
 * so it must never say "saved": on 22 Dec 2026 a celebrant confirmed by the
 * email's button, read "is saved to your account" and left without saving.
 * Their tick can't be carried over from the other browser either: whoever
 * holds a forwarded claim link could have ticked it with the owner's email.
 */
export function SaveNotice({ name, assisted, agreementOnFile }: { name: string; assisted: boolean; agreementOnFile: boolean }) {
  const listing = name.trim();
  if (assisted) {
    return (
      <div role="status" className="mb-6 rounded-2xl surface-raised p-4">
        <p className="text-[15px] leading-relaxed">
          <span className="font-semibold">Your email is confirmed. One step left.</span> {listing || "Your profile"} isn&apos;t saved yet:{" "}
          {agreementOnFile ? "" : "tick the agreement below, then "}tap <span className="font-semibold">Save my listing</span>.
        </p>
        <Link href="/become-a-vendor/start?review=1" className="mt-2 inline-block text-sm text-muted-foreground underline underline-offset-2">
          Change something first
        </Link>
      </div>
    );
  }
  return (
    <div role="status" className="mb-6 flex flex-col gap-3 rounded-2xl surface-raised p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-[15px] leading-relaxed">
        <span className="font-semibold">Your email is confirmed.</span> {listing ? `${listing} is` : "Your listing is"} here with your answers. Save it
        below to finish. It&apos;s still private.
      </p>
      <Button variant="raised" className="shrink-0" nativeButton={false} render={<Link href="/become-a-vendor/start?review=1">Check my answers</Link>} />
    </div>
  );
}
