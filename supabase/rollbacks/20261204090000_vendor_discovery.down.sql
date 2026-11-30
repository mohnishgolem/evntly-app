-- Rollback for 20261204090000_vendor_discovery.
-- Deletes every research preview, discovery run and discovery event.
-- Prospects, claimable drafts and listings are NOT touched (a draft made
-- from a promoted preview stays, as an ordinary assisted draft).
drop function if exists public.discovery_find_duplicates(text, text, text, text, text, text, uuid);
drop table if exists public.vendor_discovery_events;
drop table if exists public.vendor_research_previews;
drop table if exists public.vendor_discovery_runs;
drop table if exists public.vendor_recovery_queue;
drop function if exists public.vendor_recovery_queue_dnc();
drop function if exists public.vendor_research_previews_guard();
drop function if exists public.vendor_research_previews_dnc();
drop index if exists public.vendor_prospects_name_norm_idx;
drop index if exists public.vendor_prospects_domain_norm_idx;
drop index if exists public.vendor_prospects_instagram_norm_idx;
drop function if exists public.discovery_norm_name(text);
drop function if exists public.discovery_norm_domain(text);
-- normalize_instagram() belongs to 20261201090000 and stays.
