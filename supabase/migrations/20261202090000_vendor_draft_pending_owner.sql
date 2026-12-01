-- Listing drafts that survive a browser switch (30 Nov 2026).
--
-- A self-built draft was linked to its owner only by an httpOnly cookie on
-- the browser it was started in. Most vendors start in Facebook's or
-- Instagram's in-app browser and confirm their email in Mail/Safari/Gmail,
-- where there is no cookie, so 3 of the last 5 self-built drafts were never
-- saved as listings although their owners made an account.
--
-- NOT APPLIED. Needs Sai's approval before it touches production.
--
-- 1. vendor_listing_drafts.pending_user_id / pending_at: the account created
--    (or signed in) on the browser holding the draft cookie. That account,
--    once its email is verified, can open and save the draft from any
--    browser. Self drafts only: an assisted draft stays bound to the verified
--    email the owner gave permission with (constraint below).
--    Still nothing public: the table stays service-role only (RLS on, no
--    policies, no grants); server actions check the session's user id.
-- 2. vendor_listing_drafts.claim_link_by / claim_link_at: which admin made a
--    fresh claim link and when. Admins can now do that for unclaimed self
--    drafts too (rescuing an orphaned draft); the link is shown once and sent
--    by the admin themselves. Nothing is sent automatically.
--
-- Rollback: supabase/rollbacks/20261202090000_vendor_draft_pending_owner.down.sql

-- 1 ---------------------------------------------------------------------------
alter table public.vendor_listing_drafts
  add column if not exists pending_user_id uuid references auth.users (id) on delete set null,
  add column if not exists pending_at timestamptz;

alter table public.vendor_listing_drafts drop constraint if exists vendor_listing_drafts_pending_self_only;
alter table public.vendor_listing_drafts add constraint vendor_listing_drafts_pending_self_only
  check (pending_user_id is null or origin = 'self');

-- The lookup on a signed-in vendor's first visit (pendingDraftFor).
create index if not exists vendor_listing_drafts_pending_user_idx
  on public.vendor_listing_drafts (pending_user_id)
  where pending_user_id is not null and claimed_at is null;

-- 2 ---------------------------------------------------------------------------
alter table public.vendor_listing_drafts
  add column if not exists claim_link_by uuid references auth.users (id) on delete set null,
  add column if not exists claim_link_at timestamptz;

-- Unchanged, restated so a reviewer sees it: nobody but the service role.
alter table public.vendor_listing_drafts enable row level security;
revoke all on public.vendor_listing_drafts from anon, authenticated;
