-- Rollback for 20261209090000_vendor_quote_links.
--
-- Quote requests and bookings created from links stay (they are real
-- customers' requests). Their share_source 'quote_link' is moved to null
-- first, because the old check doesn't allow it; origin stays 'vendor_link'
-- (origin has no check). page_views rows with source 'quote_link' lose
-- the source the same way. The links themselves are dropped.

select cron.unschedule('expire-vendor-quote-links') where exists (select 1 from cron.job where jobname = 'expire-vendor-quote-links');
select cron.unschedule('purge-expired-vendor-quote-links') where exists (select 1 from cron.job where jobname = 'purge-expired-vendor-quote-links');

drop function if exists public.admin_quote_link_funnel(integer);
drop function if exists public.purge_expired_vendor_quote_links();
drop function if exists public.expire_vendor_quote_links();
drop function if exists public.record_vendor_quote_link_view(text);
drop function if exists public.claim_vendor_quote_link(text, uuid);
drop table if exists public.vendor_quote_link_pilot;
drop table if exists public.vendor_quote_links;
drop function if exists public.vendor_quote_links_guard();

-- lock_quote_share_source lets privileged writers (this rollback) change it.
update public.quote_requests set share_source = null where share_source = 'quote_link';
alter table public.quote_requests drop constraint if exists quote_requests_share_source_check;
alter table public.quote_requests add constraint quote_requests_share_source_check
  check (share_source is null or share_source in ('share_story', 'share_link', 'share_qr'));

create or replace function public.guard_quote_requests_insert()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if public.is_privileged_writer() or public.is_admin() then return new; end if;
  new.status := 'pending';
  new.quoted_amount := null;
  new.vendor_note := null;
  new.booking_id := null;
  new.stripe_session_id := null;
  new.match_score := null;
  new.match_reason := null;
  new.service_description := null;
  new.coverage_hours := null;
  new.travel_fee_cents := null;
  new.inclusions := '{}';
  new.delivery_days := null;
  new.deposit_cents := null;
  new.cancellation_terms := null;
  if (select count(*) from public.quote_requests q
      where q.client_user_id = auth.uid() and q.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many quote requests. Please try again later.';
  end if;
  return new;
end;
$function$;

update public.page_views set source = null where source = 'quote_link';
alter table public.page_views drop constraint if exists page_views_source_check;
alter table public.page_views add constraint page_views_source_check check (
  source is null or source in (
    'instagram_bio', 'instagram_story', 'instagram_dm', 'waitlist_email', 'direct_outreach', 'meta_ads', 'referral', 'direct',
    'facebook_group', 'facebook_dm', 'email_outreach', 'share_story', 'share_link', 'share_qr'
  )
);
