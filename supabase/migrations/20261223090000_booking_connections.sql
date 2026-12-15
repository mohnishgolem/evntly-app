-- Connections: a customer can invite people they're planning an event with
-- (a partner, a parent, a friend) onto one of their bookings.
--
-- A member can see the booking, its vendor and the booking's message thread
-- ("<providerId>:<customerUserId>"), and can write in that thread. A member
-- can NOT pay, agree payment plans, approve milestones, cancel, dispute,
-- review or invite: every one of those already checks the caller is the
-- booking's customer or vendor by user id (bookings_update_participant,
-- enforce_bookings_lockdown, payment_plans/payment_milestones/job_cards/
-- booking_disputes policies and RPCs, guard_reviews_write), none of them
-- relies on "can read the booking", and nothing below changes them.
--
--   * booking_members  who is a member of which booking (max 5 per booking).
--   * booking_invites  one-use invite links. Only a SHA-256 of the token is
--                      stored; the token itself is returned once, to the
--                      customer who created it. Links expire after 7 days.
--   * RPCs             create / revoke / preview / accept an invite, remove a
--                      member (customer) or leave (member), my_connections().
--   * Read access      members read their booking through member_booking()
--                      (no price, notes or payment ids) and the thread's
--                      messages from when they joined, only while their
--                      booking is active; the message RPCs (conversation_messages,
--                      my_conversations, conversation_context) and the
--                      attachment checks learn about members; members' messages
--                      go to the vendor (fill_message_recipient).
--
-- Rollback: supabase/rollbacks/20261223090000_booking_connections.down.sql

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.booking_members (
  booking_id text not null references public.bookings (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role = 'member'),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (booking_id, user_id)
);
create index if not exists booking_members_user_id_idx on public.booking_members (user_id);

create table if not exists public.booking_invites (
  id uuid primary key default gen_random_uuid(),
  booking_id text not null references public.bookings (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid not null references auth.users (id) on delete cascade,
  email text check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz
);
create index if not exists booking_invites_booking_id_idx on public.booking_invites (booking_id);

-- Thread lookups by conversation (members' threads, the customer's view).
create index if not exists messages_conversation_id_created_at_idx on public.messages (conversation_id, created_at);

alter table public.booking_members enable row level security;
alter table public.booking_invites enable row level security;
revoke all on table public.booking_members from anon, authenticated;
revoke all on table public.booking_invites from anon, authenticated;
-- Writes only go through the security-definer RPCs below.
grant select on table public.booking_members to authenticated;
-- Never the token hash.
grant select (id, booking_id, email, created_at, expires_at, accepted_at, revoked_at) on table public.booking_invites to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers (security definer: they read bookings/booking_members without
-- going through those tables' RLS, so policies can use them without recursion)
-- ---------------------------------------------------------------------------

-- The caller's role on a booking: 'customer', 'vendor', 'member' or null.
create or replace function public.booking_role(p_booking_id text)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when (select auth.uid()) is null then null
    when b.client_user_id = (select auth.uid()) then 'customer'
    when b.provider_owner_user_id = (select auth.uid()) then 'vendor'
    when exists (select 1 from public.booking_members bm where bm.booking_id = b.id and bm.user_id = (select auth.uid())) then 'member'
  end
  from public.bookings b
  where b.id = p_booking_id;
$$;
revoke execute on function public.booking_role(text) from public, anon;
grant execute on function public.booking_role(text) to authenticated;

-- Booking ids the caller is a member of (evaluated once per statement in policies).
create or replace function public.my_member_booking_ids()
returns text[]
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(array_agg(bm.booking_id), '{}')
  from public.booking_members bm
  where bm.user_id = (select auth.uid());
$$;
revoke execute on function public.my_member_booking_ids() from public, anon;
grant execute on function public.my_member_booking_ids() to authenticated;

-- Conversation ids ("<providerId>:<customerUserId>") of the bookings the caller is a member of.
create or replace function public.my_member_conversation_ids()
returns text[]
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(array_agg(distinct b.provider_id || ':' || b.client_user_id::text), '{}')
  from public.booking_members bm
  join public.bookings b on b.id = bm.booking_id
  where bm.user_id = (select auth.uid()) and b.client_user_id is not null
    and b.status not in ('cancelled', 'declined');
$$;
revoke execute on function public.my_member_conversation_ids() from public, anon;
grant execute on function public.my_member_conversation_ids() to authenticated;

create or replace function public.is_conversation_member(p_conversation_id text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select p_conversation_id = any (public.my_member_conversation_ids());
$$;
revoke execute on function public.is_conversation_member(text) from public, anon;
grant execute on function public.is_conversation_member(text) to authenticated;

-- When the caller joined a still-active booking in this conversation. A
-- member sees the thread's messages from then on, never what the customer
-- and vendor said before, and nothing once that booking is cancelled.
create or replace function public.member_conversation_since(p_conversation_id text)
returns timestamptz
language sql
stable
security definer
set search_path to ''
as $$
  select min(bm.created_at)
  from public.booking_members bm
  join public.bookings b on b.id = bm.booking_id
  where bm.user_id = (select auth.uid()) and b.client_user_id is not null
    and b.provider_id || ':' || b.client_user_id::text = p_conversation_id
    and b.status not in ('cancelled', 'declined');
$$;
revoke execute on function public.member_conversation_since(text) from public, anon;
grant execute on function public.member_conversation_since(text) to authenticated;

-- The booking as a member sees it: no price, notes, customer contact details
-- or payment ids. Members get no SELECT policy on bookings itself.
create or replace function public.member_booking(p_booking_id text)
returns table (id text, provider_id text, provider_name text, service_type text, event_date date,
               event_time text, event_address text, status text, client_user_id uuid)
language sql
stable
security definer
set search_path to ''
as $$
  select b.id, b.provider_id, b.provider_name, b.service_type, b.event_date,
         b.event_time::text, b.event_address, b.status, b.client_user_id
  from public.bookings b
  where b.id = p_booking_id
    and exists (select 1 from public.booking_members bm where bm.booking_id = b.id and bm.user_id = (select auth.uid()));
$$;
revoke execute on function public.member_booking(text) from public, anon;
grant execute on function public.member_booking(text) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

-- Members see who else is on the booking; the customer and vendor see everyone.
drop policy if exists booking_members_select_party on public.booking_members;
create policy booking_members_select_party on public.booking_members
  for select to authenticated
  using (public.booking_role(booking_id) is not null);

-- Only the booking's customer sees its invites (never the token hash).
drop policy if exists booking_invites_select_customer on public.booking_invites;
create policy booking_invites_select_customer on public.booking_invites
  for select to authenticated
  using (public.booking_role(booking_id) = 'customer');

-- No bookings policy for members: they read it through member_booking().
drop policy if exists bookings_select_member on public.bookings;

-- Members can read the rows of their booking's thread (content stays
-- column-revoked: text only comes through the masking RPCs). Inserts stay on
-- messages_insert_own; fill_message_recipient decides who may write where.
drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages
  for select to authenticated
  using (
    conversation_id = any ((select public.my_member_conversation_ids())::text[])
    and created_at >= public.member_conversation_since(conversation_id)
  );

-- Attachments: members can upload to and open files in their booking's thread
-- (attachment_readable still holds back unscanned/contact files pre-booking).
drop policy if exists message_attachments_participant_insert on storage.objects;
create policy message_attachments_participant_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'message-attachments'
    and (
      public.is_conversation_participant((storage.foldername(name))[1] || ':' || (storage.foldername(name))[2])
      or public.is_conversation_member((storage.foldername(name))[1] || ':' || (storage.foldername(name))[2])
    )
  );

drop policy if exists message_attachments_participant_read on storage.objects;
create policy message_attachments_participant_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'message-attachments'
    and (
      public.is_conversation_participant((storage.foldername(name))[1] || ':' || (storage.foldername(name))[2])
      or public.is_conversation_member((storage.foldername(name))[1] || ':' || (storage.foldername(name))[2])
    )
    and (owner_id = (select auth.uid())::text or public.attachment_readable(name))
  );

-- ---------------------------------------------------------------------------
-- Messaging
-- ---------------------------------------------------------------------------

-- Who can see a message: its sender or recipient (as before), the customer
-- of the conversation (so they see their members' messages to the vendor),
-- and members of a booking in that conversation.
create or replace function public.can_read_message(p_sender uuid, p_recipient uuid, p_conversation_id text, p_created_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select (select auth.uid()) is not null and (
    p_sender = (select auth.uid())
    or p_recipient = (select auth.uid())
    or split_part(p_conversation_id, ':', 2) = (select auth.uid())::text
    or p_created_at >= public.member_conversation_since(p_conversation_id)
  );
$$;
revoke execute on function public.can_read_message(uuid, uuid, text, timestamptz) from public, anon;
grant execute on function public.can_read_message(uuid, uuid, text, timestamptz) to authenticated;

create or replace function public.fill_message_recipient()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare me uuid := auth.uid(); vendor record; customer_id uuid; recipient uuid; as_member boolean := false;
begin
  if new.provider_id is null or split_part(new.conversation_id, ':', 1) <> new.provider_id then raise exception 'Invalid conversation.'; end if;
  select owner_user_id, owner_email, status into vendor from public.service_providers where id = new.provider_id;
  select u.id into customer_id from auth.users u where u.id::text = split_part(new.conversation_id, ':', 2);
  if vendor.owner_email is null or customer_id is null then raise exception 'This vendor isn''t accepting messages.'; end if;
  if me is not null and me = vendor.owner_user_id then recipient := customer_id;
  elsif me is not null and me = customer_id then recipient := vendor.owner_user_id;
  -- A member of a booking in this conversation writes to the vendor.
  elsif me is not null and public.is_conversation_member(new.conversation_id) then
    recipient := vendor.owner_user_id;
    as_member := true;
  else raise exception 'You don''t have access to this conversation.';
  end if;
  if public.is_blocked_between_ids(me, recipient) then raise exception 'You can''t send messages in this conversation.'; end if;
  -- Members write on the customer's booking: a block between the customer
  -- and the vendor closes the thread for them too.
  if as_member and public.is_blocked_between_ids(customer_id, vendor.owner_user_id) then
    raise exception 'You can''t send messages in this conversation.';
  end if;
  -- First message of a conversation: there has to be a reason for it.
  if not exists (select 1 from public.messages m where m.conversation_id = new.conversation_id)
     and not exists (select 1 from public.quote_requests q where q.vendor_id = new.provider_id and q.client_user_id = customer_id)
     and not exists (select 1 from public.bookings b where b.provider_id = new.provider_id and b.client_user_id = customer_id) then
    if me = vendor.owner_user_id then
      raise exception 'You can message a customer once they''ve requested a quote or booked you.';
    elsif vendor.status is distinct from 'approved' then
      raise exception 'This vendor isn''t accepting messages.';
    end if;
  end if;
  new.sender_email := public.current_email(me, new.sender_email);
  new.recipient_email := public.current_email(recipient, vendor.owner_email);
  if new.attachment_file_uri is not null then
    if new.attachment_file_uri not like split_part(new.conversation_id, ':', 1) || '/' || split_part(new.conversation_id, ':', 2) || '/%'
       or new.attachment_file_uri like '%..%' or new.attachment_type is null
       or new.attachment_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'application/pdf') then
      raise exception 'Invalid attachment.';
    end if;
    new.attachment_thumbnail_uri := null;
  elsif coalesce(btrim(new.content), '') = '' then
    raise exception 'Write a message first.';
  end if;
  new.created_by := me::text;
  return new;
end;
$$;

-- The thread, with who sent each message (members' names are shown to everyone in it).
drop function if exists public.conversation_messages(text);
create function public.conversation_messages(p_conversation_id text)
returns table (
  id text,
  created_at timestamptz,
  content text,
  read boolean,
  from_me boolean,
  provider_id text,
  customer_initiated boolean,
  attachment_file_uri text,
  attachment_type text,
  attachment_scan text,
  sender_name text,
  sender_role text
)
language sql
stable
security definer
set search_path to ''
as $$
  select m.id, m.created_at,
         case when public.conversation_is_booked(m.provider_id, m.conversation_id)
              then m.content else public.mask_contact_info(m.content) end,
         m.read, m.sender_user_id = (select auth.uid()), m.provider_id,
         m.customer_initiated, m.attachment_file_uri, m.attachment_type, m.attachment_scan,
         case when m.sender_user_id = sp.owner_user_id then coalesce(sp.name, 'Vendor')
              else public.short_display_name(su.raw_user_meta_data ->> 'full_name', su.email) end,
         case when m.sender_user_id = sp.owner_user_id then 'vendor'
              when m.sender_user_id::text = split_part(m.conversation_id, ':', 2) then 'customer'
              else 'member' end
  from public.messages m
  left join public.service_providers sp on sp.id = m.provider_id
  left join auth.users su on su.id = m.sender_user_id
  where m.conversation_id = p_conversation_id
    and public.can_read_message(m.sender_user_id, m.recipient_user_id, m.conversation_id, m.created_at)
  order by m.created_at;
$$;
revoke execute on function public.conversation_messages(text) from public, anon;
grant execute on function public.conversation_messages(text) to authenticated;

create or replace function public.my_conversations()
returns table (conversation_id text, provider_id text, last_content text, last_attachment_type text,
               last_at timestamptz, unread_count integer, counterpart_name text, i_am_vendor boolean, booked boolean)
language sql
stable
security definer
set search_path to ''
as $$
  with me as (select auth.uid() as id),
  -- The customer's own threads and the threads of bookings they're a member of.
  own_convs as (
    select b.provider_id || ':' || b.client_user_id::text as cid
    from public.bookings b, me
    where b.client_user_id = me.id
  ),
  member_convs as (
    select c.cid, public.member_conversation_since(c.cid) as since
    from unnest(public.my_member_conversation_ids()) as c(cid)
  ),
  mine_ids as (
    select m.id from public.messages m, me where m.sender_user_id = me.id or m.recipient_user_id = me.id
    union
    select m.id from public.messages m where m.conversation_id in (select cid from own_convs)
    union
    select m.id from public.messages m join member_convs mc on mc.cid = m.conversation_id and m.created_at >= mc.since
  ),
  mine as (select m.* from public.messages m where m.id in (select id from mine_ids)),
  latest as (select distinct on (mine.conversation_id) mine.* from mine order by mine.conversation_id, mine.created_at desc),
  convs as (
    select l.conversation_id, l.provider_id, l.content, l.attachment_type, l.created_at,
      (select count(*)::int from mine x where x.conversation_id = l.conversation_id and not x.read and x.recipient_user_id = (select id from me)) as unread,
      case when sp.owner_user_id = (select id from me) then public.short_display_name(cu.raw_user_meta_data ->> 'full_name', cu.email) else coalesce(sp.name, 'Vendor') end as counterpart,
      coalesce(sp.owner_user_id = (select id from me), false) as i_am_vendor,
      exists (select 1 from public.bookings b where b.provider_id = l.provider_id and b.client_user_id = cu.id and b.status <> 'cancelled') as booked
    from latest l
    left join public.service_providers sp on sp.id = l.provider_id
    left join auth.users cu on cu.id::text = split_part(l.conversation_id, ':', 2)
  )
  select conversation_id, provider_id,
         case when booked then content else public.mask_contact_info(content) end,
         attachment_type, created_at, unread, counterpart, i_am_vendor, booked
  from convs
  order by created_at desc;
$$;

-- Thread header context; members get the vendor as counterpart and everyone
-- gets the names of the booking's members.
drop function if exists public.conversation_context(text);
create function public.conversation_context(p_conversation_id text)
returns table (provider_id text, provider_name text, counterpart_name text,
               i_am_vendor boolean, booked boolean, can_message boolean,
               i_am_member boolean, member_names text[])
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  me uuid := auth.uid();
  pid text := split_part(p_conversation_id, ':', 1);
  cid text := split_part(p_conversation_id, ':', 2);
  sp record;
  cu record;
  related boolean;
  is_member boolean;
begin
  if me is null or pid = '' or cid = '' or p_conversation_id <> pid || ':' || cid then
    return;
  end if;
  select s.id, s.name, s.owner_user_id, s.status into sp from public.service_providers s where s.id = pid;
  if sp.id is null then return; end if;
  select u.id, u.email, u.raw_user_meta_data ->> 'full_name' as full_name into cu
  from auth.users u where u.id::text = cid;
  if cu.id is null then return; end if;
  is_member := coalesce(me is distinct from sp.owner_user_id and me <> cu.id
                        and public.is_conversation_member(p_conversation_id), false);
  if me is distinct from sp.owner_user_id and me <> cu.id and not is_member then return; end if;

  related := exists (select 1 from public.messages m where m.conversation_id = p_conversation_id)
    or exists (select 1 from public.quote_requests q where q.vendor_id = pid and q.client_user_id = cu.id)
    or exists (select 1 from public.bookings b where b.provider_id = pid and b.client_user_id = cu.id);

  return query select
    pid,
    sp.name,
    case when me = sp.owner_user_id then public.short_display_name(cu.full_name, cu.email)
         else coalesce(sp.name, 'Vendor') end,
    me = sp.owner_user_id,
    exists (select 1 from public.bookings b
            where b.provider_id = pid and b.client_user_id = cu.id and b.status <> 'cancelled'),
    related or (me = cu.id and sp.status = 'approved') or is_member,
    is_member,
    coalesce((
      select array_agg(public.short_display_name(u.raw_user_meta_data ->> 'full_name', u.email) order by bm.created_at)
      from public.booking_members bm
      join public.bookings b on b.id = bm.booking_id
      join auth.users u on u.id = bm.user_id
      where b.provider_id = pid and b.client_user_id = cu.id and b.status not in ('cancelled', 'declined')
    ), '{}');
end;
$$;
revoke execute on function public.conversation_context(text) from public, anon;
grant execute on function public.conversation_context(text) to authenticated;

create or replace function public.attachment_readable(p_path text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.messages m
    where m.attachment_file_uri = p_path
      and public.can_read_message(m.sender_user_id, m.recipient_user_id, m.conversation_id, m.created_at)
      and (
        m.sender_user_id = (select auth.uid())
        or m.attachment_scan in ('clear', 'error')
        or exists (
          select 1 from public.bookings b
          where b.provider_id = m.provider_id
            and b.client_user_id::text = split_part(m.conversation_id, ':', 2)
            and b.status <> 'cancelled'
        )
      )
  );
$$;

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------

-- Customer only. Returns the token once; only its SHA-256 is stored.
create or replace function public.create_booking_invite(p_booking_id text, p_email text default null)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path to ''
as $$
declare
  me uuid := auth.uid();
  b record;
  clean_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  new_token text;
  new_id uuid;
  new_expiry timestamptz;
begin
  if me is null then raise exception 'Please log in again.' using errcode = '42501'; end if;
  select id, client_user_id, status into b from public.bookings where id = p_booking_id;
  if b.id is null or b.client_user_id is distinct from me then
    raise exception 'Only the person who made this booking can invite people to it.' using errcode = '42501';
  end if;
  if b.status in ('cancelled', 'declined') then raise exception 'This booking was %.', b.status; end if;
  if (select count(*) from public.booking_members where booking_id = b.id) >= 5 then
    raise exception 'A booking can have up to 5 people besides you. Remove someone to invite another person.';
  end if;
  if (select count(*) from public.booking_invites i
      where i.booking_id = b.id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) >= 10 then
    raise exception 'You have 10 open invites for this booking. Cancel one before making another.';
  end if;
  if (select count(*) from public.booking_invites i where i.invited_by = me and i.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'You''ve made a lot of invites in the last hour. Please try again later.';
  end if;
  if clean_email is not null and (char_length(clean_email) > 254 or clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Check the email address.';
  end if;

  -- 244 random bits from two v4 UUIDs (gen_random_uuid uses a strong RNG).
  new_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.booking_invites (booking_id, token_hash, invited_by, email)
  values (b.id, encode(sha256(convert_to(new_token, 'UTF8')), 'hex'), me, clean_email)
  returning id, booking_invites.expires_at into new_id, new_expiry;
  return query select new_id, new_token, new_expiry;
end;
$$;
revoke execute on function public.create_booking_invite(text, text) from public, anon;
grant execute on function public.create_booking_invite(text, text) to authenticated;

create or replace function public.revoke_booking_invite(p_invite_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path to ''
as $$
begin
  update public.booking_invites i set revoked_at = now()
  where i.id = p_invite_id and i.accepted_at is null and i.revoked_at is null
    and exists (select 1 from public.bookings b where b.id = i.booking_id and b.client_user_id = (select auth.uid()));
  if not found then raise exception 'That invite can''t be cancelled.'; end if;
end;
$$;
revoke execute on function public.revoke_booking_invite(uuid) from public, anon;
grant execute on function public.revoke_booking_invite(uuid) to authenticated;

-- What the invite page shows. Booking details only for a usable invite.
create or replace function public.preview_booking_invite(p_token text)
returns table (status text, booking_id text, provider_name text, service_type text, event_date date, invited_by_name text)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  me uuid := auth.uid();
  i record;
  b record;
  inviter record;
  st text;
begin
  if me is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return query select 'invalid'::text, null::text, null::text, null::text, null::date, null::text;
    return;
  end if;
  select * into i from public.booking_invites x where x.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if i.id is null then
    return query select 'invalid'::text, null::text, null::text, null::text, null::date, null::text;
    return;
  end if;
  select bk.id, bk.client_user_id, bk.provider_owner_user_id, bk.provider_name, bk.service_type, bk.event_date, bk.status
    into b from public.bookings bk where bk.id = i.booking_id;
  st := case
    when exists (select 1 from public.booking_members bm where bm.booking_id = b.id and bm.user_id = me) then 'member'
    when me = b.client_user_id then 'own_booking'
    when me = b.provider_owner_user_id then 'vendor'
    when i.revoked_at is not null then 'revoked'
    when i.accepted_at is not null then 'used'
    when i.expires_at <= now() then 'expired'
    when b.status in ('cancelled', 'declined') then 'cancelled'
    when i.email is not null and i.email is distinct from (
      select lower(u.email) from auth.users u where u.id = me and u.email_confirmed_at is not null
    ) then 'wrong_email'
    when (select count(*) from public.booking_members bm where bm.booking_id = b.id) >= 5 then 'full'
    else 'ok' end;
  if st not in ('ok', 'member') then
    return query select st, null::text, null::text, null::text, null::date, null::text;
    return;
  end if;
  select u.email, u.raw_user_meta_data ->> 'full_name' as full_name into inviter from auth.users u where u.id = i.invited_by;
  return query select st, b.id, b.provider_name, b.service_type, b.event_date,
    public.short_display_name(inviter.full_name, inviter.email, 'Someone');
end;
$$;
revoke execute on function public.preview_booking_invite(text) from public, anon;
grant execute on function public.preview_booking_invite(text) to authenticated;

create or replace function public.accept_booking_invite(p_token text)
returns text
language plpgsql
volatile
security definer
set search_path to ''
as $$
declare
  me uuid := auth.uid();
  my_email text;
  i record;
  b record;
begin
  if me is null then raise exception 'Please log in to accept this invite.' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'This invite link isn''t valid.'; end if;
  select * into i from public.booking_invites x
  where x.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if i.id is null then raise exception 'This invite link isn''t valid.'; end if;

  -- One accept at a time per booking, so the cap holds under concurrency.
  perform pg_advisory_xact_lock(hashtext('booking_members:' || i.booking_id));
  select id, client_user_id, provider_owner_user_id, status into b from public.bookings where id = i.booking_id;

  if exists (select 1 from public.booking_members bm where bm.booking_id = b.id and bm.user_id = me) then
    return b.id;
  end if;
  if i.revoked_at is not null then raise exception 'This invite was cancelled. Ask for a new link.'; end if;
  if i.accepted_at is not null then raise exception 'This invite has already been used. Ask for a new link.'; end if;
  if i.expires_at <= now() then raise exception 'This invite has expired. Ask for a new link.'; end if;
  if b.status in ('cancelled', 'declined') then raise exception 'This booking was %.', b.status; end if;
  if me = b.client_user_id then raise exception 'This is your own booking.'; end if;
  if me = b.provider_owner_user_id then raise exception 'You''re the vendor on this booking.'; end if;
  if i.email is not null then
    select lower(u.email) into my_email from auth.users u where u.id = me and u.email_confirmed_at is not null;
    if my_email is distinct from i.email then
      raise exception 'This invite was sent to a different email address. Log in with that address (confirmed) to accept it.';
    end if;
  end if;
  if public.is_blocked_between_ids(me, b.client_user_id) or public.is_blocked_between_ids(me, b.provider_owner_user_id) then
    raise exception 'You can''t join this booking.';
  end if;
  if (select count(*) from public.booking_members bm where bm.booking_id = b.id) >= 5 then
    raise exception 'This booking already has the most people it can have.';
  end if;

  insert into public.booking_members (booking_id, user_id, invited_by) values (b.id, me, i.invited_by);
  update public.booking_invites set accepted_at = now(), accepted_by = me where id = i.id;
  return b.id;
end;
$$;
revoke execute on function public.accept_booking_invite(text) from public, anon;
grant execute on function public.accept_booking_invite(text) to authenticated;

-- The customer or the vendor removes a member; a member removes themselves (leaves).
create or replace function public.remove_booking_member(p_booking_id text, p_user_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path to ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Please log in again.' using errcode = '42501'; end if;
  if p_user_id is distinct from me and coalesce(public.booking_role(p_booking_id), '') not in ('customer', 'vendor') then
    raise exception 'Only the person who made this booking, or its vendor, can remove people from it.' using errcode = '42501';
  end if;
  delete from public.booking_members where booking_id = p_booking_id and user_id = p_user_id;
  if not found then raise exception 'That person isn''t on this booking.'; end if;
end;
$$;
revoke execute on function public.remove_booking_member(text, uuid) from public, anon;
grant execute on function public.remove_booking_member(text, uuid) to authenticated;

-- People the caller shares at least one booking with (as the customer or a
-- member), with those bookings. Vendors aren't connections.
create or replace function public.my_connections()
returns table (user_id uuid, name text, avatar_url text, bookings jsonb)
language sql
stable
security definer
set search_path to ''
as $$
  with me as (select auth.uid() as id),
  my_bookings as (
    select b.id from public.bookings b, me where b.client_user_id = me.id
    union
    select unnest(public.my_member_booking_ids())
  ),
  people as (
    select b.id as booking_id, b.client_user_id as user_id
    from public.bookings b where b.id in (select id from my_bookings) and b.client_user_id is not null
    union
    select bm.booking_id, bm.user_id from public.booking_members bm where bm.booking_id in (select id from my_bookings)
  )
  select p.user_id,
         public.short_display_name(u.raw_user_meta_data ->> 'full_name', u.email, 'Evntly member'),
         coalesce(nullif(pu.avatar_url, ''), nullif(u.raw_user_meta_data ->> 'avatar_url', '')),
         jsonb_agg(jsonb_build_object(
           'id', b.id, 'provider_name', b.provider_name, 'service_type', b.service_type,
           'event_date', b.event_date, 'status', b.status
         ) order by b.event_date desc)
  from people p
  join public.bookings b on b.id = p.booking_id
  join auth.users u on u.id = p.user_id
  left join public.users pu on pu.id = p.user_id::text
  where p.user_id <> (select id from me)
  group by p.user_id, u.raw_user_meta_data, u.email, pu.avatar_url
  order by max(b.event_date) desc;
$$;
revoke execute on function public.my_connections() from public, anon;
grant execute on function public.my_connections() to authenticated;

-- Who is planning a booking, for its page: the customer who booked it
-- (role 'customer') and its members. Visible to the customer, vendor and members.
create or replace function public.booking_people(p_booking_id text)
returns table (user_id uuid, name text, avatar_url text, is_me boolean, joined_at timestamptz, role text)
language sql
stable
security definer
set search_path to ''
as $$
  with people as (
    select b.client_user_id as user_id, b.created_at as joined_at, 'customer'::text as role
    from public.bookings b where b.id = p_booking_id and b.client_user_id is not null
    union all
    select bm.user_id, bm.created_at, 'member' from public.booking_members bm where bm.booking_id = p_booking_id
  )
  select p.user_id,
         public.short_display_name(u.raw_user_meta_data ->> 'full_name', u.email, 'Evntly member'),
         coalesce(nullif(pu.avatar_url, ''), nullif(u.raw_user_meta_data ->> 'avatar_url', '')),
         p.user_id = (select auth.uid()),
         p.joined_at,
         p.role
  from people p
  join auth.users u on u.id = p.user_id
  left join public.users pu on pu.id = p.user_id::text
  where public.booking_role(p_booking_id) is not null
  order by p.role = 'member', p.joined_at;
$$;
revoke execute on function public.booking_people(text) from public, anon;
grant execute on function public.booking_people(text) to authenticated;
