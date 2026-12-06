-- Outreach worker targets.
--
-- Each worker can have a target: how many vendors should SUBMIT a listing
-- through their link (first worker: 200). The worker's page and Admin →
-- Workers both show progress against it. Counting is unchanged: vendors who
-- claimed through the worker's link, own claims and withdrawals excluded.
--
-- Needs 20261210090000_outreach_workers.
-- Rollback: supabase/rollbacks/20261211090000_outreach_worker_targets.down.sql

alter table public.outreach_workers add column if not exists target integer;
alter table public.outreach_workers drop constraint if exists outreach_workers_target_check;
alter table public.outreach_workers add constraint outreach_workers_target_check check (target is null or target between 1 and 10000);

-- Add (or re-activate / update) a worker, now with an optional target.
-- Re-adding an existing worker keeps their link and only changes the name,
-- target and on/off state.
drop function if exists public.admin_add_outreach_worker(text, text);
create or replace function public.admin_add_outreach_worker(p_email text, p_display_name text, p_target integer default null)
returns table (user_id uuid, campaign text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  target_user uuid;
  slug text;
  tag text;
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.' using errcode = '42501'; end if;
  if char_length(v_name) not between 1 and 60 then raise exception 'Give the worker a name (up to 60 characters).' using errcode = 'P0001'; end if;
  if p_target is not null and p_target not between 1 and 10000 then raise exception 'The target must be between 1 and 10,000.' using errcode = 'P0001'; end if;

  select u.id into target_user from auth.users u where lower(u.email) = lower(btrim(coalesce(p_email, ''))) limit 1;
  if target_user is null then
    raise exception 'No account uses that email. Ask them to sign up at evntlyapp.com first.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.users pu where pu.id = target_user::text and pu.role = 'admin') then
    raise exception 'That account is an admin already.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.outreach_workers w where w.user_id = target_user) then
    update public.outreach_workers w
       set active = true, deactivated_at = null, display_name = v_name, target = p_target
     where w.user_id = target_user;
  else
    slug := left(regexp_replace(lower(split_part(v_name, ' ', 1)), '[^a-z0-9]', '', 'g'), 20);
    if slug = '' then slug := 'worker'; end if;
    loop
      tag := 'w-' || slug || '-' || left(replace(gen_random_uuid()::text, '-', ''), 6);
      begin
        insert into public.outreach_workers (user_id, display_name, campaign, created_by, target)
        values (target_user, v_name, tag, auth.uid(), p_target);
        exit;
      exception when unique_violation then
        -- tag clash, extremely unlikely: try another
      end;
    end loop;
  end if;

  insert into public.admin_audit_log (actor_user_id, action, target_table, target_id, new_value)
  values (auth.uid(), 'outreach_worker_added', 'outreach_workers', target_user::text,
          jsonb_build_object('display_name', v_name, 'target', p_target));

  return query select w.user_id, w.campaign from public.outreach_workers w where w.user_id = target_user;
end;
$$;
revoke all on function public.admin_add_outreach_worker(text, text, integer) from public, anon;
grant execute on function public.admin_add_outreach_worker(text, text, integer) to authenticated;

drop function if exists public.admin_outreach_workers();
create or replace function public.admin_outreach_workers()
returns table (user_id uuid, display_name text, email text, campaign text, active boolean, created_at timestamptz,
               joined integer, submitted integer, approved integer, target integer)
language sql
stable
security definer
set search_path to ''
as $$
  select w.user_id, w.display_name, u.email::text, w.campaign, w.active, w.created_at,
         count(a.id)::integer,
         count(a.id) filter (where a.status in ('submitted', 'needs_changes', 'approved'))::integer,
         count(a.id) filter (where a.status = 'approved')::integer,
         w.target
  from public.outreach_workers w
  left join auth.users u on u.id = w.user_id
  left join public.beta_applications a
    on a.campaign = w.campaign and a.status <> 'withdrawn' and a.user_id <> w.user_id
  where public.is_admin()
  group by w.user_id, w.display_name, u.email, w.campaign, w.active, w.created_at, w.target
  order by w.active desc, w.created_at;
$$;
revoke all on function public.admin_outreach_workers() from public, anon;
grant execute on function public.admin_outreach_workers() to authenticated;

drop function if exists public.my_outreach_worker();
create or replace function public.my_outreach_worker()
returns table (display_name text, campaign text, target integer)
language sql
stable
security definer
set search_path to ''
as $$
  select w.display_name, w.campaign, w.target
  from public.outreach_workers w
  where w.user_id = auth.uid() and w.active;
$$;
revoke all on function public.my_outreach_worker() from public, anon;
grant execute on function public.my_outreach_worker() to authenticated;
