import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { VendorSignupWizard } from "@/components/vendor-signup-wizard";
import { pendingDraftFor } from "@/lib/vendor-journey/server";
import { builderPath, singleVendorEntry } from "@/lib/vendor-journey/paths";
import { Button } from "@/components/ui/button";
import { FEE_CHANGE_PROMISE, FEE_SUMMARY, SETUP_TIME } from "@/lib/vendor-terms";

const WHAT_YOU_NEED = [
  "Your business name and a short description (your ABN is optional)",
  "Your pricing and the suburbs you service",
  "3 photos of your work and one package (what's included and the price) before you submit for review",
  "Everything saves as you go, so you can finish later",
];

// Signed-out visitors create an account first: the wizard's submit needs
// one, and asking at the end lost everything they'd typed. Signed-in users who already have a listing are sent to manage
// it instead of filling in a form that would only bounce them on submit —
// submitVendorListing allows one listing per account.
export default async function VendorSignupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([getCurrentUser(), searchParams]);
  // One way in: this old address (emails, bookmarks, ads) leads to the
  // listing builder, keeping the link's source tags.
  const single = singleVendorEntry();
  if (single && !session) redirect(builderPath(params));
  if (session) {
    const supabase = await createClient();
    const { data: existing } = await supabase
      .rpc("my_service_providers")
      .select("id, status")
      .limit(1)
      .maybeSingle();
    // A saved draft is finished on its own page (photos, packages, submit).
    if (existing?.status === "draft") redirect("/vendor-dashboard/finish");
    if (existing) redirect("/vendor-dashboard/business");
    // Started a listing before signing up (/become-a-vendor): continue it
    // rather than starting this form from scratch. Sign-up and email
    // confirmation always land vendors here, from whichever browser they
    // confirmed in (the draft is linked to the account made on the first one).
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const draft = await pendingDraftFor({ id: user?.id, email: user?.email, emailVerified: !!user?.email_confirmed_at });
    if (draft) redirect("/become-a-vendor/save");
    // No listing and no draft yet: build one (no questions asked twice).
    if (single) redirect(builderPath(params));
  }

  if (!session) {
    return (
      <div className="min-h-full bg-canvas">
      <div className="mx-auto max-w-lg px-4 py-12">
        <p className="text-eyebrow text-primary-text">For event businesses</p>
        <h1 className="mt-2 mb-3 text-title">List your business on Evntly</h1>
        <p className="mb-6 text-[15px] leading-relaxed text-muted-foreground">
          {FEE_SUMMARY} Customers find you, send you their event details, and you reply with a quote.
          Setting up takes {SETUP_TIME}. {FEE_CHANGE_PROMISE}
        </p>
        <div className="surface-raised mb-6 rounded-card p-5">
          <p className="mb-3 font-medium">What you&apos;ll need</p>
          <ul className="space-y-2 text-sm">
            {WHAT_YOU_NEED.map((item) => (
              <li key={item} className="flex gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-text" aria-hidden />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-2">
          <Button size="lg" nativeButton={false} render={<Link href="/signup?role=vendor">Create your free vendor account</Link>} />
          <Button
            size="lg"
            variant="raised"
            nativeButton={false}
            render={<Link href={`/login?next=${encodeURIComponent("/vendor-signup")}`}>I already have an account</Link>}
          />
        </div>
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Every listing is checked by our team before it goes live.{" "}
          <Link href="/help/vendors" className="underline underline-offset-2">
            Vendor guide
          </Link>
        </p>
      </div>
      </div>
    );
  }

  return <VendorSignupWizard />;
}
