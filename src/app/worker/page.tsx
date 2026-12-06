import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/data/user";
import { createClient } from "@/lib/supabase/server";
import { campaignLink } from "@/lib/founding/sources";
import { categoryLabel } from "@/lib/config";
import { WorkerCopyLink } from "@/components/worker/copy-link";
import { TargetProgress } from "@/components/worker/target-progress";

export const metadata: Metadata = { title: "My sign-ups", robots: { index: false, follow: false } };

const PATH = "/worker";
const date = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Sydney" });

// An outreach worker's page: their personal link and ONLY the vendors who
// came through it (business name, category, status). The database decides
// who is a worker and what they see (my_outreach_worker, my_outreach_signups);
// nobody else's applications or contact details ever reach this page.
export default async function WorkerPage() {
  const session = await getCurrentUser();
  if (!session) redirect(`/login?next=${encodeURIComponent(PATH)}`);

  const supabase = await createClient();
  const [{ data: me }, { data: signups }] = await Promise.all([supabase.rpc("my_outreach_worker"), supabase.rpc("my_outreach_signups")]);
  const worker = me?.[0];

  if (!worker) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <h1 className="text-2xl font-bold tracking-tight">My sign-ups</h1>
        <p className="mt-3 text-[15px] text-muted-foreground">
          This page is for Evntly&apos;s outreach team. Your account isn&apos;t set up for it. If you think it should be, message Sai.
        </p>
      </div>
    );
  }

  const rows = signups ?? [];
  const submitted = rows.filter((r) => r.status === "Submitted" || r.status === "Approved").length;
  const approved = rows.filter((r) => r.status === "Approved").length;
  const stats = [
    { label: "Joined", value: rows.length },
    { label: "Submitted a listing", value: submitted },
    { label: "Approved", value: approved },
  ];

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">Hi {worker.display_name}</h1>
      <p className="mt-1 text-[15px] text-muted-foreground">Vendors who sign up through your link appear here.</p>

      <section aria-labelledby="link-heading" className="mt-8">
        <h2 id="link-heading" className="mb-3 text-lg font-semibold">
          Your link
        </h2>
        <WorkerCopyLink link={campaignLink("direct_outreach", worker.campaign)} />
        <p className="mt-2 text-sm text-muted-foreground">
          Send this to vendors who said yes. They sign up themselves with their own email. Never fill in the form for them.
        </p>
      </section>

      <section aria-labelledby="stats-heading" className="mt-8">
        <h2 id="stats-heading" className="sr-only">
          Your numbers
        </h2>
        {worker.target ? (
          <div className="mb-4 surface-raised rounded-card p-4">
            <TargetProgress submitted={submitted} target={worker.target} label="Your target: vendors who submit a listing" />
          </div>
        ) : null}
        <dl className="grid grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="surface-raised rounded-card p-4 text-center">
              <dt className="text-xs text-muted-foreground">{s.label}</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums">{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="list-heading" className="mt-8">
        <h2 id="list-heading" className="mb-3 text-lg font-semibold">
          Your sign-ups
        </h2>
        {rows.length === 0 ? (
          <p className="surface-raised rounded-card p-5 text-sm text-muted-foreground">No sign-ups through your link yet.</p>
        ) : (
          <ul className="divide-y divide-border surface-raised rounded-card">
            {rows.map((r, i) => (
              <li key={`${r.joined_at}-${i}`} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.business_name ?? "Listing not started yet"}</span>
                  <span className="block text-xs text-muted-foreground">
                    {r.category ? `${categoryLabel(r.category)} · ` : ""}Joined {date(r.joined_at)}
                    {r.submitted_at ? ` · Submitted ${date(r.submitted_at)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{r.status}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground">Only vendors who sign up and submit their own listing count. Sai approves every listing.</p>
      </section>
    </div>
  );
}
