import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adoptHandoff, AFTER_SIGN_IN_PATH } from "@/lib/vendor-journey/continue";
import { claimFirstAutoSave } from "@/lib/vendor-journey/claim-first";

// Where full-page journey sign-ins land (the email's link on any device,
// Google). Brings the draft along when the sign-in happened on another
// device (sealed handoff, see handoff.ts), then hands over to the save page,
// which sends an existing listing to finish or the dashboard (never a second
// listing), and an open draft (this browser, or under the verified email) to
// saving. The email-code form does the same inside its action.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, url));
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("Cache-Control", "no-store");
    return res;
  };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return to("/become-a-vendor/sign-in");
  await adoptHandoff(url.searchParams.get("h"), user);
  // Claim-first: saves itself on the browser that ticked the agreements.
  const saved = await claimFirstAutoSave();
  if (saved) return to(saved);
  return to(AFTER_SIGN_IN_PATH);
}
