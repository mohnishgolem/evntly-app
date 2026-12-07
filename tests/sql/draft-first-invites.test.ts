import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261214090000_draft_first_invites, offline in PGlite. Never against production.
const prereqs = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  alter table public.service_providers add column social_link text;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, user_id uuid,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text);
  create table public.portfolio_items (id bigserial primary key, provider_id text);
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true);
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid);
  create table public.vendor_prospects (id uuid primary key default gen_random_uuid(), instagram text,
    do_not_contact boolean not null default false, do_not_contact_at timestamptz,
    do_not_contact_reason text check (char_length(do_not_contact_reason) <= 200),
    constraint vendor_prospects_dnc_has_time check (not do_not_contact or do_not_contact_at is not null));
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language sql as $$ select true $$;
  create function public.release_readiness() returns jsonb language sql stable as $$
  select jsonb_build_object(
    '20261208090000_claim_first', true
  );
$$;
`;
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const ownership = readMigration("migrations/20261201100000_claim_ownership_verification.sql");
const up = readMigration("migrations/20261214090000_draft_first_invites.sql");
const down = readMigration("rollbacks/20261214090000_draft_first_invites.down.sql");

const ADMIN = "00000000-0000-0000-0000-00000000000a";
let n = 0;
const hash = () => String(++n).padStart(64, "0");
const q = (v: string | null) => (v === null ? "null" : `'${v.replace(/'/g, "''")}'`);
type Db = Awaited<ReturnType<typeof setupDb>>["db"];

const prospect = async (db: Db, ig: string | null = null) =>
  (await db.query(`insert into public.vendor_prospects (instagram) values (${q(ig)}) returning id`)).rows[0].id as string;

async function invite(
  db: Db,
  o: { name?: string; ig?: string; prospect?: string | null; basis?: string | null; expires?: string } = {}
) {
  const token = hash();
  const data = JSON.stringify({ businessName: o.name ?? `Florist ${n}`, instagram: o.ig ?? "", serviceType: "florist" });
  const id = (
    await db.query(
      `select public.prepare_draft_first_invite(${q(token)}, ${q(data)}::jsonb, ${o.prospect === undefined ? "null" : q(o.prospect)}::uuid,
        '${ADMIN}', 'Instagram bio lists DMs for enquiries', ${o.basis === undefined ? q("https://www.instagram.com/ivyfloral/") : q(o.basis)},
        ${o.expires ?? "now() + interval '14 days'"}) as id`
    )
  ).rows[0].id as string;
  return { id, token };
}
const row = async (db: Db, id: string) => (await db.query(`select * from public.vendor_listing_drafts where id='${id}'`)).rows[0];

it("prepare: needs a prospect and a contact-basis page, no owner email, same refusals as any prepared draft", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqs, drafts, ownership, up]);

  expect(await err(invite(db))).toMatch(/Link the draft to its prospect/);
  const p = await prospect(db, "ivyfloral");
  expect(await err(invite(db, { prospect: p, basis: null }))).toMatch(/contact route/);
  expect(await err(invite(db, { prospect: p, basis: "ivyfloral.com.au" }))).toMatch(/contact route/);

  const { id } = await invite(db, { name: "Ivy Floral & Co", ig: "@ivyfloral", prospect: p });
  const r = await row(db, id);
  expect(r.prepared_basis).toBe("draft_first_invite");
  expect(r.contact_basis_url).toBe("https://www.instagram.com/ivyfloral/");
  expect(r.origin).toBe("assisted");
  expect(r.email).toBeNull();
  expect(r.permission_note).toMatch(/^Draft-first invite, owner not asked yet\./);
  const ev = (await db.query(`select action from public.vendor_listing_draft_events where draft_id='${id}' order by id`)).rows.map((x) => x.action);
  expect(ev).toEqual(["prepared", "link_issued", "edited"]);

  // Duplicate (same prospect / name), do-not-contact: refused by prepare_assisted_draft.
  expect(await err(invite(db, { name: "IVY floral & co", prospect: await prospect(db) }))).toMatch(/duplicate key/);
  const dnc = await prospect(db);
  await db.exec(`update public.vendor_prospects set do_not_contact = true, do_not_contact_at = now() where id='${dnc}'`);
  expect(await err(invite(db, { prospect: dnc }))).toMatch(/do-not-contact/);

  // Not callable by the browser roles.
  const A = "00000000-0000-0000-0000-0000000000a1";
  for (const who of ["anon", A]) {
    expect(await err(as(who, () => db.query(`select public.prepare_draft_first_invite(null, null, null, null, null, null, null)`)))).toMatch(
      /permission denied/
    );
    expect(await err(as(who, () => db.query(`select public.decline_draft_first_invite('x', null)`)))).toMatch(/permission denied/);
  }
});

it("basis is fixed once prepared, and a draft-first row can't carry an owner email", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, ownership, up]);
  const { id } = await invite(db, { prospect: await prospect(db) });

  expect(await err(db.query(`update public.vendor_listing_drafts set prepared_basis = 'owner_yes' where id='${id}'`))).toMatch(/can't be changed/);
  expect(await err(db.query(`update public.vendor_listing_drafts set contact_basis_url = 'https://x.com' where id='${id}'`))).toMatch(
    /can't be changed/
  );

  // An owner-yes draft can't be relabelled as a draft-first one later either.
  const yes = (
    await db.query(
      `select public.prepare_assisted_draft('${hash()}', '{"businessName":"Yes Studio"}'::jsonb, null, null, null, '${ADMIN}', 'IG DM reply: yes please', now(), now() + interval '14 days') as id`
    )
  ).rows[0].id;
  expect((await row(db, yes)).prepared_basis).toBe("owner_yes");
  expect(
    await err(db.query(`update public.vendor_listing_drafts set prepared_basis = 'draft_first_invite', contact_basis_url = 'https://a.au' where id='${yes}'`))
  ).toMatch(/can't be changed|draft_first_basis/);

  // Direct inserts must satisfy the shape.
  expect(
    await err(
      db.query(`insert into public.vendor_listing_drafts (token_hash, origin, prepared_basis, contact_basis_url) values ('${hash()}', 'self', 'draft_first_invite', 'https://a.au')`)
    )
  ).toMatch(/draft_first_basis/);
  expect(await err(db.query(`insert into public.vendor_listing_drafts (token_hash, prepared_basis) values ('${hash()}', 'maybe')`))).toMatch(
    /prepared_basis_check|draft_first_basis/
  );
});

it("decline: cancels at once, wipes the details, keeps the identity, puts the prospect on do-not-contact", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, ownership, up]);
  const p = await prospect(db);
  const { id, token } = await invite(db, { name: "Events Florist", prospect: p });

  expect((await db.query(`select public.decline_draft_first_invite('${token}', 'not interested') as r`)).rows[0].r).toBe(true);
  const r = await row(db, id);
  expect(r.revoked_at).not.toBeNull();
  expect(r.data).toEqual({});
  expect(r.prepared_identity?.businessName ?? null).not.toBeUndefined();
  const pr = (await db.query(`select * from public.vendor_prospects where id='${p}'`)).rows[0];
  expect(pr.do_not_contact).toBe(true);
  expect(pr.do_not_contact_at).not.toBeNull();
  expect(pr.do_not_contact_reason).toMatch(/draft-first/);
  const ev = (await db.query(`select action from public.vendor_listing_draft_events where draft_id='${id}' order by id`)).rows.map((x) => x.action);
  expect(ev.slice(-2)).toEqual(["removal_requested", "link_revoked"]);

  // Second press, unknown token: nothing happens.
  expect((await db.query(`select public.decline_draft_first_invite('${token}', 'again') as r`)).rows[0].r).toBe(false);
  expect((await db.query(`select public.decline_draft_first_invite('${hash()}', null) as r`)).rows[0].r).toBe(false);

  // A long reason still fits the prospect's 200-character limit.
  const p2 = await prospect(db);
  const second = await invite(db, { name: "Second", prospect: p2 });
  expect((await db.query(`select public.decline_draft_first_invite('${second.token}', '${"x".repeat(500)}') as r`)).rows[0].r).toBe(true);

  // An expired (not cancelled) invite can still be declined.
  const p3 = await prospect(db);
  const old = await invite(db, { name: "Old", prospect: p3, expires: "now() - interval '2 days'" });
  expect((await db.query(`select public.decline_draft_first_invite('${old.token}', 'no') as r`)).rows[0].r).toBe(true);
  expect((await db.query(`select do_not_contact from public.vendor_prospects where id='${p3}'`)).rows[0].do_not_contact).toBe(true);

  // Owner-yes drafts are not declined this way (staff confirm first).
  const yesToken = hash();
  await db.query(
    `select public.prepare_assisted_draft('${yesToken}', '{"businessName":"Yes Studio"}'::jsonb, null, null, null, '${ADMIN}', 'IG DM reply: yes please', now(), now() + interval '14 days')`
  );
  expect((await db.query(`select public.decline_draft_first_invite('${yesToken}', 'no') as r`)).rows[0].r).toBe(false);
});

it("purge: unclaimed draft-first invites go when cancelled, or a week after expiry; owner-yes keeps 30 days", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqs, drafts, ownership, up]);
  const live = await invite(db, { name: "Live", prospect: await prospect(db) });
  const expired = await invite(db, { name: "Expired", prospect: await prospect(db), expires: "now() - interval '8 days'" });
  const recent = await invite(db, { name: "Recently expired", prospect: await prospect(db), expires: "now() - interval '1 day'" });
  const declined = await invite(db, { name: "Declined", prospect: await prospect(db) });
  await db.query(`select public.decline_draft_first_invite('${declined.token}', 'no')`);
  const yes = (
    await db.query(
      `select public.prepare_assisted_draft('${hash()}', '{"businessName":"Yes Expired"}'::jsonb, null, null, null, '${ADMIN}', 'IG DM reply: yes please', now(), now() - interval '1 day') as id`
    )
  ).rows[0].id;

  await db.query(`select public.purge_expired_vendor_listing_drafts()`);
  const left = (await db.query(`select id from public.vendor_listing_drafts`)).rows.map((x) => x.id);
  expect(left).toContain(live.id);
  expect(left).toContain(yes);
  expect(left).toContain(recent.id); // keeps its delete button for a week
  expect(left).not.toContain(expired.id);
  expect(left).not.toContain(declined.id);
});

it("release_readiness() gains the entry; rollback removes the columns and functions", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqs, drafts, ownership, up]);
  const r = (await db.query(`select public.release_readiness() as r`)).rows[0].r as Record<string, boolean>;
  expect(r["20261214090000_draft_first_invites"]).toBe(true);
  expect(r["20261208090000_claim_first"]).toBe(true);

  // Re-running the migration is a no-op for the readiness entry.
  await db.exec(up);
  expect(Object.keys((await db.query(`select public.release_readiness() as r`)).rows[0].r)).toHaveLength(2);

  const { id } = await invite(db, { prospect: await prospect(db) });
  await db.exec(down);
  expect((await row(db, id)).revoked_at).not.toBeNull();
  expect(await err(db.query(`select prepared_basis from public.vendor_listing_drafts`))).toMatch(/does not exist/);
  expect(await err(db.query(`select public.decline_draft_first_invite('x', null)`))).toMatch(/does not exist/);
  expect((await db.query(`select public.release_readiness() as r`)).rows[0].r["20261214090000_draft_first_invites"]).toBe(false);
});
