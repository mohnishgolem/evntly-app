import { expect, it } from "vitest";
import { readMigration, setupDb } from "./supabase-stub";

// 20261207090000_category_photo_minimum, offline in PGlite. Never against production.
const prereqsB4 = `
  alter table auth.users add column email_confirmed_at timestamptz, add column raw_user_meta_data jsonb default '{}'::jsonb;
  alter table public.users add column created_at timestamptz default now();
  alter table public.service_providers add column pricing_model text not null default 'hourly';
  -- Production hides columns by granting select per column, not on the table.
  revoke select on public.service_providers from anon, authenticated;
  grant select (id, name, status, pricing_model, owner_user_id) on public.service_providers to anon, authenticated;
  grant update on public.service_providers to authenticated;
  create table public.page_views (id bigserial primary key, created_at timestamptz default now(), kind text, visitor_id text, vendor_id text, user_id uuid, source text,
    constraint page_views_kind_check check (kind in ('home')));
  create table public.funnel_events (id bigserial primary key, created_at timestamptz default now(), event text, source text, campaign text, detail text, visitor_id text,
    constraint funnel_events_event_check check (event in ('claim_click')));
  create table public.beta_applications (id uuid primary key default gen_random_uuid(), user_id text, campaign text, source text, status text);
  create table public.portfolio_items (id bigserial primary key, provider_id text, created_at timestamptz default now());
  create table public.vendor_packages (id bigserial primary key, provider_id text, active boolean default true, created_at timestamptz default now());
  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid, created_at timestamptz default now());
  -- Same shape as submit_listing_for_review (19 Nov / B4): its package check is patched.
  create function public.submit_listing_for_review(p_provider_id text) returns text language plpgsql security definer set search_path to '' as $f$
  declare c record;
  begin
    select * into c from public.listing_completion(p_provider_id);
    if c.photos < 3 then raise exception 'Add at least 3 photos of your work first (you have %).', c.photos using errcode = 'P0001'; end if;
    if c.packages < 1 then
      raise exception 'Add at least one package first.' using errcode = 'P0001';
    end if;
    update public.service_providers set status = 'pending_review' where id = p_provider_id;
    return 'pending_review';
  end;
  $f$;
  create function public.listing_completion(p_provider_id text) returns table (photos integer, packages integer, complete boolean) language sql as $f$ select 0, 0, false $f$;
  create function public.listing_submit_blockers(p_provider_id text) returns text[] language sql security definer set search_path to '' as $f$
  select array_remove(array[
    case when c.photos < 3 then 'photos' end,
    case when c.packages < 1 and not c.complete then 'package' end
  ], null)
  from public.listing_completion(p_provider_id) c;
  $f$;
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
`;
const original = prereqsB4.replace(/  create function public\.listing_submit_blockers[\s\S]*?\$f\$;\n/, "");
const drafts = readMigration("migrations/20261130090000_vendor_listing_drafts.sql");
const quote = readMigration("migrations/20261206090000_quote_profile.sql");
const up = readMigration("migrations/20261207090000_category_photo_minimum.sql");
const down = readMigration("rollbacks/20261207090000_category_photo_minimum.down.sql");
const A = "00000000-0000-0000-0000-0000000000a1";
const LONG = "We run the dance floor from the first song to the last: we plan the night with you, read the room, keep the MC in the loop and bring our own lights and sound.";
const SHORT = "Party DJ in Sydney.";
const MID = "Relaxed, candid wedding photography across Sydney; edited gallery within three weeks."; // 80-149

type Db = Awaited<ReturnType<typeof setupDb>>["db"];
async function listing(db: Db, o: { category: string; photos: number; packages?: number; bio?: string; model?: string; profile?: boolean }) {
  await db.exec(`alter table public.service_providers add column if not exists service_type text, add column if not exists bio text`);
  const id = (
    await db.query(
      `insert into public.service_providers (owner_user_id, name, status, pricing_model, service_type, bio) values ($1, 'L', 'draft', $2, $3, $4) returning id`,
      [A, o.model ?? "fixed", o.category, o.bio ?? null]
    )
  ).rows[0].id as string;
  for (let i = 0; i < o.photos; i++) await db.exec(`insert into public.portfolio_items (provider_id) values ('${id}')`);
  for (let i = 0; i < (o.packages ?? 1); i++) await db.exec(`insert into public.vendor_packages (provider_id) values ('${id}')`);
  if (o.profile) await db.exec(`update public.service_providers set quote_services='{A1,B2,C3}', quote_needs='Date, venue and guests', quote_reply_hours=24 where id='${id}'`);
  return id;
}
const c = async (db: Db, id: string) => (await db.query(`select * from public.listing_completion('${id}')`)).rows[0];
const pre = `alter table public.service_providers add column if not exists service_type text, add column if not exists bio text;`;

it("service-led: 1 photo + 150-character description; everyone else 3 photos + 80-character description", { timeout: 60_000 }, async () => {
  const { db } = await setupDb([prereqsB4, pre, drafts, quote, up]);
  const cases: [Parameters<typeof listing>[1], boolean][] = [
    [{ category: "dj", photos: 1, bio: LONG }, true],
    [{ category: "mc", photos: 1, bio: LONG }, true],
    [{ category: "celebrant", photos: 1, bio: LONG }, true],
    [{ category: "event_planner", photos: 1, bio: LONG }, true],
    [{ category: "dj", photos: 1, bio: SHORT }, false], // description needed
    [{ category: "dj", photos: 0, bio: LONG }, false],
    [{ category: "dj", photos: 1, bio: LONG, packages: 0 }, false], // still a package…
    [{ category: "dj", photos: 1, bio: LONG, packages: 0, model: "quote", profile: true }, true], // …or quote details
    [{ category: "dj", photos: 1, bio: MID }, false], // 80 is not enough for service-led
    [{ category: "photographer", photos: 1, bio: LONG }, false],
    [{ category: "photographer", photos: 3, bio: SHORT }, false], // visual work: 80+ characters
    [{ category: "photographer", photos: 3, bio: MID }, true],
    [{ category: "florist", photos: 2, bio: MID }, false],
    [{ category: "venue", photos: 3 }, false], // no description at all
    [{ category: "venue", photos: 3, bio: MID }, true],
  ];
  for (const [o, want] of cases) expect((await c(db, await listing(db, o))).complete, JSON.stringify(o)).toBe(want);
  expect(await c(db, await listing(db, { category: "dj", photos: 1, bio: LONG }))).toMatchObject({ min_photos: 1, description_ok: true, description_min: 150 });
  expect(await c(db, await listing(db, { category: "florist", photos: 3, bio: MID }))).toMatchObject({ min_photos: 3, description_ok: true, description_min: 80 });
  expect((await db.query(`select * from public.listing_completion('nope')`)).rows).toEqual([
    { photos: 0, packages: 0, complete: false, min_photos: 3, description_ok: false, description_min: 80 },
  ]);
});

it("submit and B4's blockers use the same per-category rule; re-run safe", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([prereqsB4, pre, drafts, quote, up]);
  const submit = (id: string) => db.query(`select public.submit_listing_for_review('${id}') as r`);
  const blockers = async (id: string) => (await db.query(`select public.listing_submit_blockers('${id}') as b`)).rows[0].b;
  const dj = await listing(db, { category: "dj", photos: 1, bio: LONG });
  expect(await blockers(dj)).toEqual([]);
  expect((await submit(dj)).rows[0].r).toBe("pending_review");
  const djShort = await listing(db, { category: "dj", photos: 1, bio: SHORT });
  expect(await blockers(djShort)).toEqual(["description"]);
  expect(await err(submit(djShort))).toMatch(/description of at least 150/);
  const photog = await listing(db, { category: "photographer", photos: 1, bio: MID });
  expect(await blockers(photog)).toEqual(["photos"]);
  const photogShort = await listing(db, { category: "photographer", photos: 3, bio: SHORT });
  expect(await blockers(photogShort)).toEqual(["description"]);
  expect(await err(submit(photogShort))).toMatch(/description of at least 80 characters/);
  expect(await err(submit(photog))).toMatch(/Add at least 3 photo\(s\) of your work first \(you have 1\)/);
  const djNone = await listing(db, { category: "dj", photos: 0, bio: LONG });
  expect(await err(submit(djNone))).toMatch(/Add at least 1 photo\(s\)/);
  await db.exec(up); // second run: no double patch
  const def = (await db.query(`select pg_get_functiondef('public.submit_listing_for_review(text)'::regprocedure) d`)).rows[0].d as string;
  expect(def.match(/c\.min_photos/g)?.length).toBe(2);
});

it("works on the original submit too (no B4), and rollback restores 3 photos for everyone", { timeout: 60_000 }, async () => {
  const { db, err } = await setupDb([original, pre, drafts, quote, up]);
  const dj = await listing(db, { category: "dj", photos: 1, bio: LONG });
  expect((await db.query(`select public.submit_listing_for_review('${dj}') as r`)).rows[0].r).toBe("pending_review");
  await db.exec(down);
  const dj2 = await listing(db, { category: "dj", photos: 1, bio: LONG });
  expect(await err(db.query(`select public.submit_listing_for_review('${dj2}')`))).toMatch(/Add at least 3 photos/);
  expect((await c(db, dj2)).complete).toBe(false);
  expect(await err(db.query(`select public.min_photos_for('dj')`))).toMatch(/does not exist/);
  expect(await err(db.query(`select public.description_min_for('dj')`))).toMatch(/does not exist/);
});

it("release_readiness(): plain true/false per migration, callable by anon (deploy gate)", { timeout: 60_000 }, async () => {
  const { db, as, err } = await setupDb([prereqsB4, pre, drafts, quote, up]);
  const r = (await db.query(`select public.release_readiness() as r`)).rows[0].r as Record<string, boolean>;
  expect(Object.keys(r)).toHaveLength(7);
  expect(r["20261206090000_quote_profile"]).toBe(true);
  expect(r["20261207090000_category_photo_minimum"]).toBe(true);
  expect(r["20261201100000_claim_ownership_verification"]).toBe(false); // not loaded in this test database
  for (const v of Object.values(r)) expect(typeof v).toBe("boolean");
  expect(await as("anon", async () => typeof (await db.query(`select public.release_readiness() as r`)).rows[0].r)).toBe("object");
  await db.exec(down);
  expect(await err(db.query(`select public.release_readiness()`))).toMatch(/does not exist/);
});
