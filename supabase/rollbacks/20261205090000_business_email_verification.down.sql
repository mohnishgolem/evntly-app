-- Rollback for 20261205090000_business_email_verification.
-- Turn the app flag CLAIM_BUSINESS_EMAIL_VERIFY off FIRST.
-- Keeps every ownership decision already made (ownership_verified_at/_note)
-- and the audit log; only the business-email challenge goes away. Pending
-- claims fall back to the channel code or the admin check.
drop function if exists public.verify_by_business_email_login(uuid, text);
drop function if exists public.verify_business_email_code(uuid, text);
drop function if exists public.start_business_email_challenge(uuid, text);
drop function if exists public.pending_claim_for(uuid);
drop trigger if exists trg_vendor_listing_drafts_business_email on public.vendor_listing_drafts;
drop function if exists public.guard_business_email();
drop function if exists public.business_email_trust(uuid);
drop function if exists public.same_site(text, text);
drop function if exists public.url_host(text);
drop function if exists public.email_domain(text);
alter table public.vendor_listing_drafts
  drop constraint if exists vendor_listing_drafts_business_email_evidence,
  drop column if exists business_email_challenge_sends,
  drop column if exists business_email_challenge_expires_at,
  drop column if exists business_email_challenge_hash,
  drop column if exists business_email_evidence_url,
  drop column if exists business_email;
drop table if exists public.shared_email_domains;
