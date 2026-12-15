import { beforeEach, describe, expect, it } from "vitest";
import { readMigration, setupDb, sha } from "./supabase-stub";

// 20261223090000_booking_connections, offline in PGlite. Never against
// production. The stand-ins below copy the live definitions of what the
// migration builds on (bookings/messages policies, the messaging helpers);
// the real-schema checks for payments, cancelling, reviews and disputes are in
// supabase/tests/booking_connections_regression.body.sql (QA database).
const prereqs = `
  alter table auth.users add column raw_user_meta_data jsonb default '{}'::jsonb;
  alter table auth.users add column email_confirmed_at timestamptz default now();
  alter table public.users add column avatar_url text;
  alter table public.service_providers add column owner_email text;

  create table public.bookings (id text primary key default gen_random_uuid()::text, provider_id text not null, provider_name text,
    service_type text not null default 'dj', event_date date not null default current_date + 30, status text not null default 'confirmed',
    client_user_id uuid, provider_owner_user_id uuid, total_price numeric, event_time text, event_address text, created_at timestamptz not null default now());
  alter table public.bookings enable row level security;
  create policy bookings_select_participant on public.bookings for select
    using (client_user_id = (select auth.uid()) or provider_owner_user_id = (select auth.uid()) or public.is_admin());
  create policy bookings_update_participant on public.bookings for update
    using (client_user_id = (select auth.uid()) or provider_owner_user_id = (select auth.uid()) or public.is_admin());
  grant select, update on public.bookings to authenticated;

  create table public.payment_plans (id uuid primary key default gen_random_uuid(), booking_id text references public.bookings (id),
    vendor_user_id uuid, customer_user_id uuid, status text default 'proposed');
  alter table public.payment_plans enable row level security;
  create policy payment_plans_select_party on public.payment_plans for select
    using (vendor_user_id = (select auth.uid()) or customer_user_id = (select auth.uid()) or public.is_admin());
  grant select on public.payment_plans to authenticated;

  create table public.quote_requests (id text primary key default gen_random_uuid()::text, vendor_id text, client_user_id uuid);
  create table public.blocked_users (blocker_user_id uuid, blocked_user_id uuid);

  create function public.is_blocked_between_ids(a uuid, b uuid) returns boolean language sql stable security definer set search_path to '' as $$
    select a is not null and b is not null and exists (select 1 from public.blocked_users
      where (blocker_user_id = a and blocked_user_id = b) or (blocker_user_id = b and blocked_user_id = a)); $$;
  create function public.current_email(p_user_id uuid, p_fallback text default null) returns text language sql stable security definer set search_path to '' as $$
    select coalesce((select u.email from auth.users u where u.id = p_user_id), p_fallback); $$;
  create function public.short_display_name(full_name text, email text, fallback text default 'Customer') returns text
    language plpgsql immutable set search_path to '' as $$
    declare
      source text := coalesce(nullif(btrim(full_name), ''), split_part(coalesce(email, ''), '@', 1));
      words text[];
    begin
      select array_agg(w) into words
      from unnest(regexp_split_to_array(regexp_replace(source, '\\d+', '', 'g'), '[\\s._+-]+')) as w where w <> '';
      if words is null then return fallback; end if;
      if array_length(words, 1) = 1 then return initcap(words[1]); end if;
      return initcap(words[1]) || ' ' || upper(left(words[array_length(words, 1)], 1)) || '.';
    end $$;
  create function public.mask_contact_info(p text) returns text language sql immutable as $$ select p $$;
  create function public.conversation_is_booked(p_provider_id text, p_conversation_id text) returns boolean
    language sql stable security definer set search_path to '' as $$
    select exists (select 1 from public.bookings b where b.provider_id = p_provider_id
      and b.client_user_id::text = split_part(p_conversation_id, ':', 2) and b.status <> 'cancelled'); $$;
  create function public.is_conversation_participant(p_conversation_id text) returns boolean
    language sql stable security definer set search_path to '' as $$
    select split_part(p_conversation_id, ':', 2) = (select auth.uid())::text
      or exists (select 1 from public.service_providers sp where sp.id = split_part(p_conversation_id, ':', 1) and sp.owner_user_id = (select auth.uid())); $$;

  create table public.messages (id text primary key default gen_random_uuid()::text, created_at timestamptz not null default clock_timestamp(),
    created_by text, conversation_id text not null, sender_email text not null, recipient_email text not null default '', content text not null,
    booking_id text, provider_id text, read boolean default false, customer_initiated boolean, attachment_file_uri text,
    attachment_type text, attachment_thumbnail_uri text, sender_user_id uuid, recipient_user_id uuid, attachment_scan text);
  alter table public.messages enable row level security;
  create policy messages_insert_own on public.messages for insert with check (sender_user_id = (select auth.uid()));
  create policy messages_select_participant on public.messages for select
    using (sender_user_id = (select auth.uid()) or recipient_user_id = (select auth.uid()));
  create policy messages_update_participant on public.messages for update
    using (sender_user_id = (select auth.uid()) or recipient_user_id = (select auth.uid()));
  grant select (id, created_at, conversation_id, provider_id, read, sender_user_id, recipient_user_id, created_by, customer_initiated),
    insert, update (read) on public.messages to authenticated;
  create function public.fill_message_recipient() returns trigger language plpgsql as $$ begin return new; end $$;
  create trigger trg_messages_fill_recipient before insert on public.messages for each row execute function public.fill_message_recipient();
  create function public.sync_ids() returns trigger language plpgsql security definer as $$ begin
    new.sender_user_id := (select id from auth.users where email = new.sender_email);
    new.recipient_user_id := (select id from auth.users where email = new.recipient_email);
    return new; end $$;
  create trigger zz_sync_user_ids before insert on public.messages for each row execute function public.sync_ids();

  create schema storage;
  grant usage on schema storage to authenticated;
  create table storage.objects (bucket_id text, name text, owner_id text);
  -- Live since 20261019160000; the migration replaces it.
  create function public.attachment_readable(p_path text) returns boolean language sql stable as $$ select false $$;
  alter table storage.objects enable row level security;
  grant select, insert on storage.objects to authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;
const up = readMigration("migrations/20261223090000_booking_connections.sql");
const down = readMigration("rollbacks/20261223090000_booking_connections.down.sql");

const CUSTOMER = "00000000-0000-0000-0000-0000000000c2";
const MEMBER = "00000000-0000-0000-0000-0000000000d1";
const OUTSIDER = "00000000-0000-0000-0000-0000000000e1";
const EXTRA = ["f1", "f2", "f3", "f4", "f5", "f6"].map((s) => `00000000-0000-0000-0000-0000000000${s}`);
const LISTING = "listing-dj";

type Setup = Awaited<ReturnType<typeof setupDb>>;
let t: Setup;
let bookingId: string;
let conversation: string;

async function seed(s: Setup) {
  const users: [string, string, string][] = [
    [CUSTOMER, "cara@example.com", "Cara Customer"],
    [MEMBER, "mo@example.com", "Mo Member"],
    [OUTSIDER, "ozzy@example.com", "Ozzy Outsider"],
    ...EXTRA.map((id, i): [string, string, string] => [id, `friend${i}@example.com`, `${["Fay", "Gus", "Hal", "Ida", "Jo", "Kim"][i]} Friend`]),
  ];
  for (const [id, email, name] of users) {
    await s.db.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('full_name', $3::text))", [id, email, name]);
    await s.db.query("insert into public.users (id, email, role) values ($1, $2, 'customer')", [id, email]);
  }
  await s.db.query("update public.users set avatar_url = 'https://example.com/mo.jpg' where id = $1", [MEMBER]);
  await s.db.query("insert into public.service_providers (id, owner_user_id, owner_email, name, status) values ($1, $2, 'alice@photo.com.au', 'Beat Drop DJs', 'approved')", [LISTING, s.A]);
  bookingId = (
    await s.db.query(
      "insert into public.bookings (provider_id, provider_name, client_user_id, provider_owner_user_id, total_price) values ($1, 'Beat Drop DJs', $2, $3, 1200) returning id",
      [LISTING, CUSTOMER, s.A]
    )
  ).rows[0].id;
  conversation = `${LISTING}:${CUSTOMER}`;
  await s.db.query("insert into public.payment_plans (booking_id, vendor_user_id, customer_user_id) values ($1, $2, $3)", [bookingId, s.A, CUSTOMER]);
}

const createInvite = async (s: Setup, as: string, booking = bookingId, email: string | null = null) =>
  (await s.as(as, () => s.db.query("select * from public.create_booking_invite($1, $2)", [booking, email]))).rows[0] as {
    invite_id: string;
    token: string;
    expires_at: string;
  };
const accept = (s: Setup, as: string, token: string) =>
  s.as(as, () => s.db.query("select public.accept_booking_invite($1) as id", [token]));
const count = async (s: Setup, as: string, sql: string, params: unknown[] = []) =>
  (await s.as(as, () => s.db.query(sql, params))).rows.length;
const send = (s: Setup, as: string, email: string, content: string) =>
  s.as(as, () =>
    s.db.query(
      "insert into public.messages (conversation_id, sender_email, provider_id, content) values ($1, $2, $3, $4)",
      [conversation, email, LISTING, content]
    )
  );
const thread = async (s: Setup, as: string) =>
  (await s.as(as, () => s.db.query("select * from public.conversation_messages($1)", [conversation]))).rows;

beforeEach(async () => {
  t = await setupDb([prereqs, up]);
  await seed(t);
}, 60_000);

describe("invites", () => {
  it("stores only a hash of the token, and only the booking's customer can create one", { timeout: 60_000 }, async () => {
    const inv = await createInvite(t, CUSTOMER);
    expect(inv.token).toMatch(/^[0-9a-f]{64}$/);
    const row = (await t.db.query("select token_hash, expires_at - created_at as ttl from public.booking_invites where id = $1", [inv.invite_id])).rows[0];
    expect(row.token_hash).toBe(sha(inv.token));
    expect(row.token_hash).not.toContain(inv.token);
    expect(String(row.ttl.days ?? row.ttl)).toMatch(/7/);

    expect(await t.err(createInvite(t, t.A))).toMatch(/Only the person who made this booking/);
    expect(await t.err(createInvite(t, OUTSIDER))).toMatch(/Only the person who made this booking/);
    expect(await t.err(t.as("anon", () => t.db.query("select * from public.create_booking_invite($1)", [bookingId])))).toMatch(/permission denied/);

    // The customer can list invites, but never read the hash column.
    expect(await count(t, CUSTOMER, "select id from public.booking_invites")).toBe(1);
    expect(await count(t, OUTSIDER, "select id from public.booking_invites")).toBe(0);
    expect(await t.err(t.as(CUSTOMER, () => t.db.query("select token_hash from public.booking_invites")))).toMatch(/permission denied/);
    // No direct writes.
    expect(await t.err(t.as(CUSTOMER, () => t.db.query("update public.booking_invites set expires_at = now() + interval '1 year'")))).toMatch(/permission denied/);
    expect(await t.err(t.as(MEMBER, () => t.db.query("insert into public.booking_members (booking_id, user_id) values ($1, $2)", [bookingId, MEMBER])))).toMatch(/permission denied/);
  });

  it("accepts once; rejects expired, revoked, used, wrong-email and own-booking invites", { timeout: 60_000 }, async () => {
    const inv = await createInvite(t, CUSTOMER);
    expect(await t.err(accept(t, CUSTOMER, inv.token))).toMatch(/your own booking/);
    expect(await t.err(accept(t, t.A, inv.token))).toMatch(/vendor on this booking/);
    expect((await accept(t, MEMBER, inv.token)).rows[0].id).toBe(bookingId);
    // Accepting again as the same person is harmless; anyone else is refused.
    expect((await accept(t, MEMBER, inv.token)).rows[0].id).toBe(bookingId);
    expect(await t.err(accept(t, OUTSIDER, inv.token))).toMatch(/already been used/);

    const expired = await createInvite(t, CUSTOMER);
    await t.db.query("update public.booking_invites set expires_at = now() - interval '1 second' where id = $1", [expired.invite_id]);
    expect(await t.err(accept(t, OUTSIDER, expired.token))).toMatch(/expired/);

    const revoked = await createInvite(t, CUSTOMER);
    expect(await t.err(t.as(MEMBER, () => t.db.query("select public.revoke_booking_invite($1)", [revoked.invite_id])))).toMatch(/can't be cancelled/);
    await t.as(CUSTOMER, () => t.db.query("select public.revoke_booking_invite($1)", [revoked.invite_id]));
    expect(await t.err(accept(t, OUTSIDER, revoked.token))).toMatch(/cancelled/);

    expect(await t.err(accept(t, OUTSIDER, "f".repeat(64)))).toMatch(/isn't valid/);
    expect(await t.err(accept(t, OUTSIDER, "not-a-token"))).toMatch(/isn't valid/);

    const forFriend = await createInvite(t, CUSTOMER, bookingId, " Friend0@Example.com ");
    expect(await t.err(accept(t, OUTSIDER, forFriend.token))).toMatch(/different email address/);
    expect((await accept(t, EXTRA[0], forFriend.token)).rows[0].id).toBe(bookingId);

    expect(await count(t, OUTSIDER, "select 1 from public.booking_members")).toBe(0);
  });

  it("previews only a usable invite, and only to signed-in people", { timeout: 60_000 }, async () => {
    const inv = await createInvite(t, CUSTOMER);
    const preview = (await t.as(OUTSIDER, () => t.db.query("select * from public.preview_booking_invite($1)", [inv.token]))).rows[0];
    expect(preview).toMatchObject({ status: "ok", booking_id: bookingId, provider_name: "Beat Drop DJs", invited_by_name: "Cara C." });
    expect(await t.err(t.as("anon", () => t.db.query("select * from public.preview_booking_invite($1)", [inv.token])))).toMatch(/permission denied/);

    await t.db.query("update public.booking_invites set expires_at = now() - interval '1 second' where id = $1", [inv.invite_id]);
    const stale = (await t.as(OUTSIDER, () => t.db.query("select * from public.preview_booking_invite($1)", [inv.token]))).rows[0];
    expect(stale).toMatchObject({ status: "expired", booking_id: null, provider_name: null });
  });

  it("caps a booking at 5 members", { timeout: 60_000 }, async () => {
    for (const friend of EXTRA.slice(0, 5)) await accept(t, friend, (await createInvite(t, CUSTOMER)).token);
    expect(await t.err(createInvite(t, CUSTOMER))).toMatch(/up to 5 people/);
    // An invite made before the booking filled up can't push it past 5 either.
    await t.db.query("delete from public.booking_members where user_id = $1", [EXTRA[4]]);
    const late = await createInvite(t, CUSTOMER);
    await accept(t, EXTRA[4], (await createInvite(t, CUSTOMER)).token);
    expect(await t.err(accept(t, EXTRA[5], late.token))).toMatch(/most people/);
  });
});

describe("what a member can and can't do", () => {
  beforeEach(async () => {
    await accept(t, MEMBER, (await createInvite(t, CUSTOMER)).token);
  });

  it("member can read the booking (without price) through member_booking; a non-member can't", { timeout: 60_000 }, async () => {
    // No bookings policy for members: price, notes and payment ids stay with the two parties.
    expect(await count(t, MEMBER, "select id from public.bookings where id = $1", [bookingId])).toBe(0);
    expect(await count(t, MEMBER, "select * from public.member_booking($1)", [bookingId])).toBe(1);
    expect(await count(t, OUTSIDER, "select * from public.member_booking($1)", [bookingId])).toBe(0);
    expect(await count(t, OUTSIDER, "select id from public.bookings where id = $1", [bookingId])).toBe(0);
    expect((await t.as(MEMBER, () => t.db.query("select public.booking_role($1) as r", [bookingId]))).rows[0].r).toBe("member");
    expect((await t.as(OUTSIDER, () => t.db.query("select public.booking_role($1) as r", [bookingId]))).rows[0].r).toBeNull();

    const people = (await t.as(MEMBER, () => t.db.query("select * from public.booking_people($1)", [bookingId]))).rows;
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({ name: "Cara C.", role: "customer", is_me: false });
    expect(people[1]).toMatchObject({ name: "Mo M.", role: "member", is_me: true });
    expect(await count(t, OUTSIDER, "select * from public.booking_people($1)", [bookingId])).toBe(0);
    expect(await count(t, OUTSIDER, "select * from public.booking_members")).toBe(0);
    expect(await count(t, t.A, "select * from public.booking_members")).toBe(1);
  });

  it("member can't cancel, see the payment plan, invite or remove others", { timeout: 60_000 }, async () => {
    const cancelled = await t.as(MEMBER, () => t.db.query("update public.bookings set status = 'cancelled' where id = $1 returning id", [bookingId]));
    expect(cancelled.rows).toHaveLength(0);
    expect((await t.db.query("select status from public.bookings where id = $1", [bookingId])).rows[0].status).toBe("confirmed");

    expect(await count(t, MEMBER, "select id from public.payment_plans where booking_id = $1", [bookingId])).toBe(0);
    expect(await t.err(createInvite(t, MEMBER))).toMatch(/Only the person who made this booking/);

    await accept(t, EXTRA[0], (await createInvite(t, CUSTOMER)).token);
    expect(await t.err(t.as(MEMBER, () => t.db.query("select public.remove_booking_member($1, $2)", [bookingId, EXTRA[0]])))).toMatch(/Only the person who made this booking/);
    expect(await t.err(t.as(MEMBER, () => t.db.query("delete from public.booking_members")))).toMatch(/permission denied/);
  });

  it("member reads and writes the booking's thread; the vendor and customer see their name", { timeout: 60_000 }, async () => {
    await send(t, CUSTOMER, "cara@example.com", "Hi, can you play our first dance?");
    await send(t, t.A, "alice@photo.com.au", "Of course!");
    await send(t, MEMBER, "mo@example.com", "It's 'At Last' by Etta James");

    const m = (await t.db.query("select sender_user_id, recipient_user_id from public.messages where sender_user_id = $1", [MEMBER])).rows[0];
    expect(m.recipient_user_id).toBe(t.A);

    for (const viewer of [CUSTOMER, t.A, MEMBER]) {
      const rows = await thread(t, viewer);
      expect(rows.map((r) => r.content)).toEqual(["Hi, can you play our first dance?", "Of course!", "It's 'At Last' by Etta James"]);
      expect(rows.map((r) => r.sender_role)).toEqual(["customer", "vendor", "member"]);
      expect(rows[2].sender_name).toBe("Mo M.");
      expect(rows[1].sender_name).toBe("Beat Drop DJs");
    }
    expect(await thread(t, OUTSIDER)).toHaveLength(0);

    // Inbox: the customer sees the member's message as the latest one.
    const inbox = (await t.as(CUSTOMER, () => t.db.query("select * from public.my_conversations()"))).rows;
    expect(inbox).toHaveLength(1);
    expect(inbox[0].last_content).toBe("It's 'At Last' by Etta James");
    const memberInbox = (await t.as(MEMBER, () => t.db.query("select * from public.my_conversations()"))).rows;
    expect(memberInbox[0]).toMatchObject({ conversation_id: conversation, counterpart_name: "Beat Drop DJs", i_am_vendor: false });

    const ctx = (await t.as(t.A, () => t.db.query("select * from public.conversation_context($1)", [conversation]))).rows[0];
    expect(ctx.member_names).toEqual(["Mo M."]);
    const memberCtx = (await t.as(MEMBER, () => t.db.query("select * from public.conversation_context($1)", [conversation]))).rows[0];
    expect(memberCtx).toMatchObject({ i_am_member: true, can_message: true, counterpart_name: "Beat Drop DJs" });
    expect(await count(t, OUTSIDER, "select * from public.conversation_context($1)", [conversation])).toBe(0);

    // Outsiders can't write into the thread.
    expect(await t.err(send(t, OUTSIDER, "ozzy@example.com", "hello"))).toMatch(/don't have access/);
    // Raw message rows (never content) are readable for the member's thread only.
    expect(await count(t, MEMBER, "select id from public.messages where conversation_id = $1", [conversation])).toBe(3);
    expect(await count(t, OUTSIDER, "select id from public.messages where conversation_id = $1", [conversation])).toBe(0);
  });

  it("a block between the customer and the vendor closes the thread for members", { timeout: 60_000 }, async () => {
    await t.db.query("insert into public.blocked_users values ($1, $2)", [t.A, CUSTOMER]);
    expect(await t.err(send(t, MEMBER, "mo@example.com", "Hello?"))).toMatch(/can't send messages/);
  });

  it("attachments: members can upload to and open files in their booking's thread only", { timeout: 60_000 }, async () => {
    const path = `${LISTING}/${CUSTOMER}/photo.jpg`;
    const insertObject = (who: string) =>
      t.as(who, () => t.db.query("insert into storage.objects values ('message-attachments', $1, $2)", [path, who]));
    await insertObject(MEMBER);
    expect(await t.err(insertObject(OUTSIDER))).toMatch(/row-level security/);
    await t.as(MEMBER, () =>
      t.db.query("insert into public.messages (conversation_id, sender_email, provider_id, content, attachment_file_uri, attachment_type, attachment_scan) values ($1, 'mo@example.com', $2, '', $3, 'image/jpeg', 'clear')", [conversation, LISTING, path])
    );
    expect(await count(t, CUSTOMER, "select name from storage.objects")).toBe(1);
    expect(await count(t, t.A, "select name from storage.objects")).toBe(1);
    expect(await count(t, OUTSIDER, "select name from storage.objects")).toBe(0);
  });

  it("a removed member, or one who left, loses access", { timeout: 60_000 }, async () => {
    await send(t, MEMBER, "mo@example.com", "Thanks!");
    await t.as(CUSTOMER, () => t.db.query("select public.remove_booking_member($1, $2)", [bookingId, MEMBER]));
    expect(await count(t, MEMBER, "select id from public.bookings where id = $1", [bookingId])).toBe(0);
    expect(await thread(t, MEMBER)).toHaveLength(1); // only their own message, as its sender
    expect(await count(t, MEMBER, "select * from public.conversation_context($1)", [conversation])).toBe(0);
    expect(await t.err(send(t, MEMBER, "mo@example.com", "Still here?"))).toMatch(/don't have access/);
    expect(await count(t, MEMBER, "select * from public.my_connections()")).toBe(0);

    await accept(t, EXTRA[1], (await createInvite(t, CUSTOMER)).token);
    await t.as(EXTRA[1], () => t.db.query("select public.remove_booking_member($1, $2)", [bookingId, EXTRA[1]]));
    expect(await count(t, EXTRA[1], "select id from public.bookings where id = $1", [bookingId])).toBe(0);
  });
});

describe("connections", () => {
  it("lists people you share a booking with, from both sides, never the vendor", { timeout: 60_000 }, async () => {
    expect(await count(t, CUSTOMER, "select * from public.my_connections()")).toBe(0);
    await accept(t, MEMBER, (await createInvite(t, CUSTOMER)).token);
    await accept(t, EXTRA[0], (await createInvite(t, CUSTOMER)).token);

    const mine = (await t.as(CUSTOMER, () => t.db.query("select * from public.my_connections() order by name"))).rows;
    expect(mine.map((r) => r.name)).toEqual(["Fay F.", "Mo M."]);
    expect(mine[1].avatar_url).toBe("https://example.com/mo.jpg");
    expect(mine[1].bookings).toEqual([expect.objectContaining({ id: bookingId, provider_name: "Beat Drop DJs" })]);

    const theirs = (await t.as(MEMBER, () => t.db.query("select * from public.my_connections() order by name"))).rows;
    expect(theirs.map((r) => r.name)).toEqual(["Cara C.", "Fay F."]);
    expect(await count(t, t.A, "select * from public.my_connections()")).toBe(0);
    expect(await count(t, OUTSIDER, "select * from public.my_connections()")).toBe(0);
  });
});

it("rolls back cleanly", { timeout: 60_000 }, async () => {
  await accept(t, MEMBER, (await createInvite(t, CUSTOMER)).token);
  await t.db.exec(down);
  const left = await t.db.query(
    "select to_regclass('public.booking_members') as m, to_regclass('public.booking_invites') as i, to_regprocedure('public.my_connections()') as f"
  );
  expect(left.rows[0]).toEqual({ m: null, i: null, f: null });
  const cols = await t.db.query(
    "select string_agg(parameter_name, ',' order by ordinal_position) as c from information_schema.parameters where specific_name like 'conversation_messages%' and parameter_mode = 'OUT'"
  );
  expect(cols.rows[0].c).not.toContain("sender_name");
  expect(await count(t, MEMBER, "select id from public.bookings")).toBe(0);
  // And can be applied again.
  await t.db.exec(up);
});
