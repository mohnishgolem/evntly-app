import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { openHandoff } from "@/lib/vendor-journey/handoff";
import { draftByToken, draftFromCookie, setDraftCookie } from "@/lib/vendor-journey/server";

// Where every sign-in from the listing journey lands (email code, the
// email's link on any device, Google). Brings the draft along when the
// sign-in happened on another device (sealed handoff, see handoff.ts), then
// sends the vendor to the one place that fits:
//   * a listing already exists → /become-a-vendor/save sends it on to
//     finish (draft) or the dashboard (live), never a second listing;
//   * a draft is open (this browser, or under their verified email) → save;
//   * nothing → the builder, to start one.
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

  const sealed = url.searchParams.get("h");
  if (sealed && user.email_confirmed_at && !(await draftFromCookie())) {
    const token = openHandoff(sealed, user.email);
    if (token && (await draftByToken(token))) await setDraftCookie(token);
  }
  return to("/become-a-vendor/save");
}
