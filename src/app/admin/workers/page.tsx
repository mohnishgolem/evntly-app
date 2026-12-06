import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { campaignLink } from "@/lib/founding/sources";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import { AddWorkerForm, WorkerToggle } from "@/components/admin-workers";
import { TargetProgress } from "@/components/worker/target-progress";

export const metadata: Metadata = { title: "Workers", robots: { index: false, follow: false } };

export default async function AdminWorkersPage() {
  const { needsEnrol } = await requireAdminPage("/admin/workers");
  if (needsEnrol) return <AdminMfaRequired />;

  const supabase = await createClient();
  const { data: workers, error } = await supabase.rpc("admin_outreach_workers");

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <AdminHeading
        title="Workers"
        description="People we pay to bring vendors onto the founding beta. Counts are vendors who claimed through each worker's link."
      />

      {error ? (
        <p className="rounded-2xl border border-border p-5 text-sm">
          Workers aren&apos;t in the database yet. Apply migration <code>20261210090000_outreach_workers.sql</code> to turn this page on.
        </p>
      ) : (
        <>
          <section aria-labelledby="add-heading" className="mb-8">
            <h2 id="add-heading" className="mb-3 text-lg font-semibold">
              Add a worker
            </h2>
            <AddWorkerForm />
          </section>

          <section aria-labelledby="list-heading">
            <h2 id="list-heading" className="mb-3 text-lg font-semibold">
              Workers
            </h2>
            {!workers?.length ? (
              <p className="surface-raised rounded-card p-5 text-sm text-muted-foreground">No workers yet.</p>
            ) : (
              <ul className="divide-y divide-border surface-raised rounded-card">
                {workers.map((w) => (
                  <li key={w.user_id} className="flex flex-col gap-3 px-4 py-4 text-sm sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {w.display_name} {!w.active && <span className="text-xs font-normal text-muted-foreground">(off)</span>}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{w.email}</span>
                      <span className="block break-all text-xs text-muted-foreground">{campaignLink("direct_outreach", w.campaign)}</span>
                      {w.target ? (
                        <div className="mt-2 max-w-sm">
                          <TargetProgress submitted={w.submitted} target={w.target} label="Target" />
                        </div>
                      ) : null}
                    </div>
                    <span className="flex shrink-0 gap-4 tabular-nums">
                      <span>
                        <span className="block text-xs text-muted-foreground">Joined</span>
                        {w.joined}
                      </span>
                      <span>
                        <span className="block text-xs text-muted-foreground">Submitted</span>
                        {w.submitted}
                      </span>
                      <span>
                        <span className="block text-xs text-muted-foreground">Approved</span>
                        {w.approved}
                      </span>
                    </span>
                    <WorkerToggle userId={w.user_id} active={w.active} name={w.display_name} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
