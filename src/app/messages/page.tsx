import type { Metadata } from "next";
import { Illustration } from "@/components/illustration";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, getUnreadMessageCount } from "@/lib/data/user";
import { sessionNavRole } from "@/lib/data/account-mode";
import { canSwitchMode } from "@/lib/account-mode";
import { AppSidebar, SidebarFrame } from "@/components/site/app-sidebar";
import { createClient } from "@/lib/supabase/server";
import { maskContactInfo } from "@/lib/contact-reveal";
import { attachmentLabel } from "@/lib/attachments";
import { PushToggle } from "@/components/push-toggle";
import { getVapidPublicKey } from "@/lib/push";

export const metadata: Metadata = {
  title: "Messages",
  robots: { index: false, follow: false },
};

export default async function MessagesPage() {
  const session = await getCurrentUser();
  if (!session) redirect("/login?next=/messages");

  const supabase = await createClient();
  // One row per conversation, newest first, with the counterpart already
  // reduced to a display name — users can't read each other's emails.
  const [{ data: threads }, pushPublicKey, unread] = await Promise.all([
    supabase.rpc("my_conversations"),
    getVapidPublicKey(),
    getUnreadMessageCount(),
  ]);
  // Messages opens from the header button; customers and vendors keep their
  // own sidebar (desktop) or rail (tablet) here.
  // The sidebar follows the business/planning mode. Threads come from
  // my_conversations, which already knows the caller's side of each one
  // (i_am_vendor), so someone who both plans and runs a business sees
  // every conversation, labelled with which side they're on.
  const role = await sessionNavRole(session);
  const isVendor = role === "vendor";
  const isCustomer = role === "customer";
  const both = canSwitchMode(session.profile?.role);

  return (
    <SidebarFrame
      rail={isVendor || isCustomer}
      sidebar={
        isVendor ? (
          <AppSidebar title="Your business" nav="vendor" rail unread={unread} />
        ) : isCustomer ? (
          <AppSidebar title="Your planning" nav="customer" rail />
        ) : null
      }
    >
      <div className="mx-auto max-w-2xl px-4 py-8">
        <h1 className="mb-6 text-2xl font-bold">Messages</h1>
        <PushToggle publicKey={pushPublicKey} compact />
        {!threads || threads.length === 0 ? (
          <div className="surface-raised rounded-card px-6 py-12 text-center">
            <Illustration name="messages" className="mx-auto mb-3 size-28" />
            <p className="font-semibold">No conversations yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Messages with vendors and customers appear here.</p>
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden surface-raised rounded-card">
            {threads.map((t) => {
              // Same masking rule as the thread page: contact info in the
              // preview stays hidden until this vendor/customer pair has a
              // real booking.
              const preview = !t.last_content
                ? attachmentLabel(t.last_attachment_type)
                : t.booked
                  ? t.last_content
                  : maskContactInfo(t.last_content);
              return (
                <Link
                  key={t.conversation_id}
                  href={`/messages/${encodeURIComponent(t.conversation_id)}`}
                  className="block px-4 py-3 transition-colors hover:bg-muted"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-medium">{t.counterpart_name}</span>
                      {both && (
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                          {t.i_am_vendor ? "Business" : "Planning"}
                        </span>
                      )}
                    </span>
                    {t.unread_count > 0 && (
                      <span className="h-2 w-2 rounded-full bg-primary" />
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">{preview}</p>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </SidebarFrame>
  );
}
