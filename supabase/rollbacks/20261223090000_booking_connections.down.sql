-- Rollback for 20261223090000_booking_connections.sql
--
-- Removes booking members and invites (their rows are deleted with the
-- tables) and puts the messaging functions and policies back to their
-- previous definitions (20261019160000, 20261020090000, 20261029130000).

-- Policies first (they use the helpers below).
drop policy if exists bookings_select_member on public.bookings;
drop policy if exists messages_select_member on public.messages;

drop policy if exists message_attachments_participant_insert on storage.objects;
create policy message_attachments_participant_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'message-attachments'
    and public.is_conversation_participant(
      (storage.foldername(name))[1] || ':' || (storage.foldername(name))[2]
    )
  );

drop policy if exists message_attachments_participant_read on storage.objects;
create policy message_attachments_participant_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'message-attachments'
    and public.is_conversation_participant(
      (storage.foldername(name))[1] || ':' || (storage.foldername(name))[2]
    )
    and (owner_id = (select auth.uid())::text or public.attachment_readable(name))
  );

-- Messaging functions as they were.
create or replace function public.fill_message_recipient()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare me uuid := auth.uid(); vendor record; customer_id uuid; recipient uuid;
begin
  if new.provider_id is null or split_part(new.conversation_id, ':', 1) <> new.provider_id then raise exception 'Invalid conversation.'; end if;
  select owner_user_id, owner_email, status into vendor from public.service_providers where id = new.provider_id;
  select u.id into customer_id from auth.users u where u.id::text = split_part(new.conversation_id, ':', 2);
  if vendor.owner_email is null or customer_id is null then raise exception 'This vendor isn''t accepting messages.'; end if;
  if me is not null and me = vendor.owner_user_id then recipient := customer_id;
  elsif me is not null and me = customer_id then recipient := vendor.owner_user_id;
  else raise exception 'You don''t have access to this conversation.';
  end if;
  if public.is_blocked_between_ids(me, recipient) then raise exception 'You can''t send messages in this conversation.'; end if;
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
  attachment_scan text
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
         m.customer_initiated, m.attachment_file_uri, m.attachment_type, m.attachment_scan
  from public.messages m
  where m.conversation_id = p_conversation_id
    and (m.sender_user_id = (select auth.uid()) or m.recipient_user_id = (select auth.uid()))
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
  mine as (select m.* from public.messages m, me where m.sender_user_id = me.id or m.recipient_user_id = me.id),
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

drop function if exists public.conversation_context(text);
create function public.conversation_context(p_conversation_id text)
returns table (provider_id text, provider_name text, counterpart_name text,
               i_am_vendor boolean, booked boolean, can_message boolean)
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
begin
  if me is null or pid = '' or cid = '' or p_conversation_id <> pid || ':' || cid then
    return;
  end if;
  select s.id, s.name, s.owner_user_id, s.status into sp from public.service_providers s where s.id = pid;
  if sp.id is null then return; end if;
  select u.id, u.email, u.raw_user_meta_data ->> 'full_name' as full_name into cu
  from auth.users u where u.id::text = cid;
  if cu.id is null or me not in (sp.owner_user_id, cu.id) then return; end if;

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
    related or (me = cu.id and sp.status = 'approved');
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
      and (m.sender_user_id = (select auth.uid())
           or m.recipient_user_id = (select auth.uid()))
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

-- New functions and tables.
drop function if exists public.booking_people(text);
drop function if exists public.my_connections();
drop function if exists public.remove_booking_member(text, uuid);
drop function if exists public.accept_booking_invite(text);
drop function if exists public.preview_booking_invite(text);
drop function if exists public.revoke_booking_invite(uuid);
drop function if exists public.create_booking_invite(text, text);
drop function if exists public.can_read_message(uuid, uuid, text, timestamptz);
drop function if exists public.member_booking(text);
drop function if exists public.member_conversation_since(text);
drop table if exists public.booking_invites;
drop table if exists public.booking_members;
drop function if exists public.is_conversation_member(text);
drop function if exists public.my_member_conversation_ids();
drop function if exists public.my_member_booking_ids();
drop function if exists public.booking_role(text);
drop index if exists public.messages_conversation_id_created_at_idx;
