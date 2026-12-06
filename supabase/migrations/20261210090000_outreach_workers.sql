-- Outreach workers.
--
-- A worker is someone Evntly pays to message vendors and bring them onto the
-- founding vendor beta (first: a freelancer on a trial, Dec 2026). They are
-- NOT admins and NOT partners. Each worker gets:
--   * a personal campaign tag, used in their link
--     (evntlyapp.com/founding-vendors?src=direct_outreach&utm_content=TAG),
--     which the claim flow already records on beta_applications.campaign;
--   * a "My sign-ups" page (/worker) listing ONLY the vendors who came through
--     their link: business name, category, status and dates. Never emails,
--     phones, notes or anyone else's applications.
-- Admins (with MFA) add a worker by the email of an account that already
-- exists, and switch them off again. Switching off hides the page at once;
-- their link keeps tagging sign-ups so nothing is lost.
--
-- All reads and writes go through the functions below. The table itself has
-- RLS on and no policies, so no client can read or change it directly.
--
-- Rollback: supabase/rollbacks/20261210090000_outreach_workers.down.sql

create table if not exists public.outreach_workers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  campaign text not null unique check (campaign ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  deactivated_at timestamptz
);
alter table public.outreach_workers enable row level security;
revoke all on public.outreach_workers from public, anon, authenticated;

create index if not exists beta_applications_campaign_idx on public.beta_applications (campaign);

-- Status as a worker sees it.
create or replace function public.outreach_status_label(p_status text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case p_status
    when 'started' then 'Joined'
    when 'submitted' then 'Submitted'
    when 'needs_changes' then 'Submitted'
    when 'approved' then 'Approved'
    when 'rejected' then 'Not approved'
    else 'Joined'
  end;
$$;

-- Admin: add (or re-activate) a worker by the email of an existing account.
create or replace function public.admin_add_outreach_worker(p_email text, p_display_name text)
returns table (user_id uuid, campaign text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  target uuid;
  slug text;
  tag text;
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.' using errcode = '42501'; end if;
  if char_length(v_name) not between 1 and 60 then raise exception 'Give the worker a name (up to 60 characters).' using errcode = 'P0001'; end if;

  select u.id into target from auth.users u where lower(u.email) = lower(btrim(coalesce(p_email, ''))) limit 1;
  if target is null then
    raise exception 'No account uses that email. Ask them to sign up at evntlyapp.com first.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.users pu where pu.id = target::text and pu.role = 'admin') then
    raise exception 'That account is an admin already.' using errcode = 'P0001';
  end if;

  -- Existing worker: switch back on, keep their tag (and link) unchanged.
  if exists (select 1 from public.outreach_workers w where w.user_id = target) then
    update public.outreach_workers w
       set active = true, deactivated_at = null, display_name = v_name
     where w.user_id = target;
  else
    slug := left(regexp_replace(lower(split_part(v_name, ' ', 1)), '[^a-z0-9]', '', 'g'), 20);
    if slug = '' then slug := 'worker'; end if;
    loop
      tag := 'w-' || slug || '-' || left(replace(gen_random_uuid()::text, '-', ''), 6);
      begin
        insert into public.outreach_workers (user_id, display_name, campaign, created_by)
        values (target, v_name, tag, auth.uid());
        exit;
      exception when unique_violation then
        -- tag clash, extremely unlikely: try another
      end;
    end loop;
  end if;

  insert into public.admin_audit_log (actor_user_id, action, target_table, target_id, new_value)
  values (auth.uid(), 'outreach_worker_added', 'outreach_workers', target::text, jsonb_build_object('display_name', v_name));

  return query select w.user_id, w.campaign from public.outreach_workers w where w.user_id = target;
end;
$$;
revoke all on function public.admin_add_outreach_worker(text, text) from public, anon;
grant execute on function public.admin_add_outreach_worker(text, text) to authenticated;

-- Admin: switch a worker on or off.
create or replace function public.admin_set_outreach_worker_active(p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public.is_admin() then raise exception 'Admins only.' using errcode = '42501'; end if;
  update public.outreach_workers
     set active = p_active, deactivated_at = case when p_active then null else now() end
   where user_id = p_user_id;
  if not found then raise exception 'No such worker.' using errcode = 'P0001'; end if;
  insert into public.admin_audit_log (actor_user_id, action, target_table, target_id, new_value)
  values (auth.uid(), case when p_active then 'outreach_worker_activated' else 'outreach_worker_deactivated' end,
          'outreach_workers', p_user_id::text, jsonb_build_object('active', p_active));
end;
$$;
revoke all on function public.admin_set_outreach_worker_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_outreach_worker_active(uuid, boolean) to authenticated;

-- Admin: every worker with their counts.
create or replace function public.admin_outreach_workers()
returns table (user_id uuid, display_name text, email text, campaign text, active boolean, created_at timestamptz,
               joined integer, submitted integer, approved integer)
language sql
stable
security definer
set search_path to ''
as $$
  select w.user_id, w.display_name, u.email::text, w.campaign, w.active, w.created_at,
         count(a.id)::integer,
         count(a.id) filter (where a.status in ('submitted', 'needs_changes', 'approved'))::integer,
         count(a.id) filter (where a.status = 'approved')::integer
  from public.outreach_workers w
  left join auth.users u on u.id = w.user_id
  left join public.beta_applications a
    on a.campaign = w.campaign and a.status <> 'withdrawn' and a.user_id <> w.user_id
  where public.is_admin()
  group by w.user_id, w.display_name, u.email, w.campaign, w.active, w.created_at
  order by w.active desc, w.created_at;
$$;
revoke all on function public.admin_outreach_workers() from public, anon;
grant execute on function public.admin_outreach_workers() to authenticated;

-- Worker: who am I (only while active)?
create or replace function public.my_outreach_worker()
returns table (display_name text, campaign text)
language sql
stable
security definer
set search_path to ''
as $$
  select w.display_name, w.campaign
  from public.outreach_workers w
  where w.user_id = auth.uid() and w.active;
$$;
revoke all on function public.my_outreach_worker() from public, anon;
grant execute on function public.my_outreach_worker() to authenticated;

-- Worker: the vendors who came through MY link. Business details only.
create or replace function public.my_outreach_signups()
returns table (business_name text, category text, status text, joined_at timestamptz, submitted_at timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  select sp.name, sp.service_type::text, public.outreach_status_label(a.status), a.created_at, a.submitted_at
  from public.outreach_workers w
  join public.beta_applications a
    on a.campaign = w.campaign and a.status <> 'withdrawn' and a.user_id <> w.user_id
  left join public.service_providers sp on sp.id = a.provider_id
  where w.user_id = auth.uid() and w.active
  order by a.created_at desc;
$$;
revoke all on function public.my_outreach_signups() from public, anon;
grant execute on function public.my_outreach_signups() to authenticated;
