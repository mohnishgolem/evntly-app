import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/data/user";
import { AdminHeading, AdminMfaRequired } from "@/components/admin-mfa-required";
import { AdminDraftActions, AdminDraftForm, OwnershipCheck } from "@/components/vendor-journey/admin-draft-tools";
import { createClient } from "@/lib/supabase/server";
import { categoryLabel } from "@/lib/config";
import { draftsDb } from "@/lib/vendor-journey/server";
import { parseDraft } from "@/lib/vendor-journey/draft";
import { codeExpired } from "@/lib/vendor-journey/mask";

export const metadata: Metadata = { title: "Vendor drafts", robots: { index: false, follow: false } };

type Row = {
  id: string;
  origin: "self" | "assisted";
  data: unknown;
  email: string | null;
  permission_note: string | null;
  permission_at: string | null;
  link_sent_at: string | null;
  claim_opened_at: string | null;
  claimed_at: string | null;
  revoked_at: string | null;
  expires_at: string;
  created_at: string;
  claimed_by: string | null;
  ownership_method: "email_match" | "email_review" | "channel_code" | null;
  ownership_verified_at: string | null;
  ownership_rejected_at: string | null;
  ownership_note: string | null;
  prepared_basis: "owner_yes" | "draft_first_invite";
  contact_basis_url: string | null;
};

type Pending = {
  id: string;
  email: string | null;
  claimed_by: string | null;
  claimed_at: string;
  ownership_method: "channel_code" | "email_review";
  ownership_code: string | null;
  ownership_code_sent_at: string | null;
  ownership_attempts: number;
  prepared_identity: { businessName?: string; instagram?: string; website?: string } | null;
};

// Unclaimed self-built drafts. Deliberately no email: an address given for
// "email me a link" was promised not to be used for anything else.
type SelfRow = {
  id: string;
  data: unknown;
  source: string | null;
  campaign: string | null;
  pending_at: string | null;
  link_sent_at: string | null;
  claim_opened_at: string | null;
  claim_link_at: string | null;
  created_at: string;
  updated_at: string;
};

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short" }) : "—");

function status(r: Row) {
  if (r.claimed_at && r.ownership_rejected_at) return "Claim rejected";
  if (r.claimed_at && !r.ownership_verified_at) return "Claimed: owner not verified";
  if (r.claimed_at) return "Claimed: owner verified";
  if (r.revoked_at) return "Revoked";
  if (new Date(r.expires_at).getTime() < Date.now()) return "Expired";
  if (r.claim_opened_at) return "Opened by owner";
  if (r.link_sent_at) return "Link sent";
  return "Not sent yet";
}

async function loadDrafts() {
  const db = draftsDb();
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  return Promise.all([
    db
      ? db
          .from("vendor_listing_drafts")
          .select(
            "id, origin, data, email, permission_note, permission_at, link_sent_at, claim_opened_at, claimed_at, revoked_at, expires_at, created_at, claimed_by, ownership_method, ownership_verified_at, ownership_rejected_at, ownership_note, prepared_basis, contact_basis_url"
          )
          .eq("origin", "assisted")
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: null, error: { message: "no db" } }),
    db
      ? db.from("vendor_listing_drafts").select("id", { count: "exact", head: true }).eq("origin", "self").gte("created_at", since)
      : Promise.resolve({ count: null }),
    (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: { step: number; stage: string; people: number }[] | null; error: { message: string } | null }>)(
      "admin_vendor_journey_funnel",
      { p_days: 30 }
    ),
    // Needs migration 20261202090000 (pending_at, claim_link_at).
    db
      ? db
          .from("vendor_listing_drafts")
          .select("id, data, source, campaign, pending_at, link_sent_at, claim_opened_at, claim_link_at, created_at, updated_at")
          .eq("origin", "self")
          .is("claimed_at", null)
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: null, error: { message: "no db" } }),
  ]);
}

async function pendingClaims(): Promise<Pending[]> {
  const db = draftsDb();
  if (!db) return [];
  const { data } = await db
    .from("vendor_listing_drafts")
    .select("id, email, claimed_by, claimed_at, ownership_method, ownership_code, ownership_code_sent_at, ownership_attempts, prepared_identity")
    .eq("origin", "assisted")
    .in("ownership_method", ["channel_code", "email_review"])
    .not("claimed_at", "is", null)
    .is("ownership_verified_at", null)
    .is("ownership_rejected_at", null)
    .order("claimed_at", { ascending: true })
    .limit(200);
  return (data ?? []) as Pending[];
}

async function businessEmailTrust(ids: string[]) {
  const out = new Map<string, { trusted: boolean; reason: string }>();
  const db = draftsDb();
  if (!db) return out;
  await Promise.all(
    ids.map(async (id) => {
      const { data } = await db.rpc("business_email_trust", { p_draft_id: id });
      const t = (data as { trusted: boolean; reason: string }[] | null)?.[0];
      // "No business email recorded" isn't worth showing.
      if (t && !/no business email/.test(t.reason)) out.set(id, t);
    })
  );
  return out;
}

async function claimantEmails(ids: string[]) {
  const db = draftsDb();
  if (!db || ids.length === 0) return new Map<string, string>();
  const { data } = await db.from("users").select("id, email").in("id", ids);
  return new Map((data ?? []).map((u) => [u.id as string, u.email as string]));
}

// Assisted drafts (prepared with the owner's permission) and the vendor
// journey funnel. Admins with MFA only; the table is service-role only.
export default async function AdminVendorDraftsPage() {
  const { needsEnrol } = await requireAdminPage("/admin/vendor-drafts");
  if (needsEnrol) return <AdminMfaRequired />;

  const [assisted, selfCount, funnel, selfOpen] = await loadDrafts();
  const notMigrated = !!assisted.error || !!funnel.error;
  const rows = (assisted.data ?? []) as Row[];
  // Every claim waiting for proof, however old (not just the newest 50 drafts).
  const awaiting = await pendingClaims();
  const claimants = await claimantEmails(awaiting.map((r) => r.claimed_by).filter((v): v is string => !!v));
  const trusts = await businessEmailTrust(awaiting.map((r) => r.id));
  const selfRows = (selfOpen.data ?? []) as SelfRow[];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <AdminHeading
        title="Vendor drafts"
        description="Prepare a private listing draft for a business owner who said yes, or a draft-first invite for one we haven't asked yet, then send them the claim link yourself. Nothing is public until they save, submit and we approve it."
      />
      {notMigrated && (
        <p className="mb-6 rounded-2xl bg-warning/15 p-4 text-sm">
          The <code>vendor_listing_drafts</code> migration (20261130090000) isn&apos;t applied yet, so drafts and the journey funnel aren&apos;t available.
        </p>
      )}

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Vendor journey, last 30 days</h2>
        {funnel.data?.length ? (
          <table className="w-full text-sm">
            <tbody>
              {funnel.data.map((f) => (
                <tr key={f.step} className={f.step === 14 ? "border-t-2 border-border" : "border-t border-border/60"}>
                  <td className="py-1.5 pr-3 text-muted-foreground tabular-nums">{f.step}</td>
                  <td className="py-1.5">{f.stage}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{f.people}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">No data yet.</p>
        )}
        {typeof selfCount.count === "number" && <p className="mt-2 text-xs text-muted-foreground">{selfCount.count} self-serve drafts started in 30 days.</p>}
      </section>

      {awaiting.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-1 text-lg font-semibold">Claims waiting for an ownership check ({awaiting.length})</h2>
          <p className="mb-3 text-sm text-muted-foreground">These listings stay private and can&apos;t be approved until the owner is confirmed. For a code: paste the message into the business&apos;s own thread; they type it in and it confirms itself.</p>
          <ul className="space-y-3">
            {awaiting.map((r) => {
              // What the admin checked when preparing, not the claimant's edits.
              const who = r.prepared_identity ?? {};
              const name = who.businessName || "this business";
              return (
                <li key={r.id} className="rounded-2xl border-2 border-warning/60 p-4">
                  <p className="font-semibold">
                    {name}{" "}
                    <span className="font-normal text-muted-foreground">
                      · prepared with {who.instagram ? `Instagram ${who.instagram}` : who.website ? `website ${who.website}` : "no link on file"}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Claimed {fmt(r.claimed_at)} by {(r.claimed_by && claimants.get(r.claimed_by)) || "an account"}
                    {r.ownership_method === "channel_code" && ` · code ${r.ownership_code_sent_at ? `sent ${fmt(r.ownership_code_sent_at)}` : "not sent yet"}`}
                    {r.ownership_attempts > 0 && ` · ${r.ownership_attempts} wrong ${r.ownership_attempts === 1 ? "try" : "tries"}${r.ownership_attempts >= 5 ? " (locked)" : ""}`}
                  </p>
                  <OwnershipCheck
                    id={r.id}
                    method={r.ownership_method}
                    email={(r.claimed_by && claimants.get(r.claimed_by)) || r.email}
                    businessName={name}
                    code={r.ownership_code}
                    codeSentAt={r.ownership_code_sent_at}
                    locked={r.ownership_attempts >= 5}
                    trust={trusts.get(r.id) ?? null}
                    claimantEmail={(r.claimed_by && claimants.get(r.claimed_by)) || null}
                    expired={codeExpired(r.ownership_code_sent_at)}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">Unclaimed self-built drafts</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Listings vendors started themselves but haven&apos;t saved, often because they confirmed their email in another browser.
          &quot;New link&quot; makes a private link to that draft, shown once. Send it yourself, only to the person who started it: whoever
          opens it can finish and save it with a verified account. Nothing is sent automatically.
        </p>
        {selfOpen.error && !notMigrated ? (
          <p className="text-sm text-muted-foreground">Needs migration 20261202090000 (vendor_draft_pending_owner).</p>
        ) : selfRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">None open.</p>
        ) : (
          <ul className="space-y-3">
            {selfRows.map((r) => {
              const d = parseDraft(r.data);
              return (
                <li key={r.id} className="rounded-2xl border border-border p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold">
                      {d.businessName || "Untitled"}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {d.serviceType ? categoryLabel(d.serviceType) : "—"}
                        {d.city ? ` · ${d.city}` : ""}
                      </span>
                    </p>
                    <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
                      {r.pending_at ? "Linked to an account" : "No account linked"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Started {fmt(r.created_at)} · Last edit {fmt(r.updated_at)} · Source {r.source ?? "—"}
                    {r.campaign ? ` (${r.campaign})` : ""} · Link made {fmt(r.claim_link_at)} · Sent {fmt(r.link_sent_at)} · Opened {fmt(r.claim_opened_at)}
                  </p>
                  <div className="mt-3">
                    <AdminDraftActions id={r.id} canRelink canRevoke={false} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-3 text-lg font-semibold">Prepare a draft with an owner&apos;s permission</h2>
        <AdminDraftForm />
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Prepared drafts</h2>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((r) => {
              const d = parseDraft(r.data);
              const open = !r.claimed_at;
              return (
                <li key={r.id} className="rounded-2xl border border-border p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold">
                      {d.businessName || "Untitled"} <span className="font-normal text-muted-foreground">· {d.serviceType ? categoryLabel(d.serviceType) : "—"}</span>
                    </p>
                    <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{status(r)}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {r.email ? `Owner email on file` : "No owner email (code check)"} ·{" "}
                    {r.prepared_basis === "draft_first_invite"
                      ? `Draft-first invite (owner not asked yet), prepared ${fmt(r.permission_at)}: ${r.permission_note}${r.contact_basis_url ? ` · Contact route: ${r.contact_basis_url}` : ""}`
                      : `Permission ${fmt(r.permission_at)}: ${r.permission_note}`}{" "}
                    · Created {fmt(r.created_at)} · Sent {fmt(r.link_sent_at)} · Opened {fmt(r.claim_opened_at)}
                  </p>
                  {open && (
                    <div className="mt-3">
                      <AdminDraftActions id={r.id} canRelink={!r.claimed_at} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
