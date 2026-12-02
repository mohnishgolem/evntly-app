import { getCurrentUser, getUnreadMessageCount } from "@/lib/data/user";
import { sessionNavRole } from "@/lib/data/account-mode";
import { getVendorAttention } from "@/lib/data/vendor-attention";
import { AppSidebar, SidebarFrame } from "@/components/site/app-sidebar";

// Frame for signed-in account pages shared by roles (/dashboard, /profile,
// /saved): customers get their five-item sidebar (desktop) or rail
// (tablet); vendors visiting a shared page (settings, profile) keep theirs.
// Admins and signed-out visitors get no sidebar. Navigation only — each
// page still checks the session itself.
export async function AccountFrame({ children }: { children: React.ReactNode }) {
  const session = await getCurrentUser();
  const role = await sessionNavRole(session);

  if (role === "customer") {
    return (
      <div className="min-h-full bg-canvas">
        <SidebarFrame rail sidebar={<AppSidebar title="Your planning" nav="customer" rail />}>
          {children}
        </SidebarFrame>
      </div>
    );
  }
  if (role === "vendor") {
    const [attention, unread] = await Promise.all([getVendorAttention(), getUnreadMessageCount()]);
    return (
      <div className="min-h-full bg-canvas">
        <SidebarFrame
          rail
          sidebar={<AppSidebar title="Your business" nav="vendor" rail leads={attention?.leadCount ?? 0} unread={unread} />}
        >
          {children}
        </SidebarFrame>
      </div>
    );
  }
  return <>{children}</>;
}
