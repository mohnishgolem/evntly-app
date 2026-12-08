-- Vendor Service Agreement 2026-12-08: the ABN becomes optional (s3 eligibility,
-- s4 review, s8 invoices, s14 suspension). Matches 20261219090000_abn_optional.
--
-- NOT APPLIED. DRAFT: needs Sai's approval (and ideally a solicitor's).
--
-- What applying it does: every vendor must accept the new version before the
-- database lets them create a listing, submit one for review, have one
-- approved, or send quotes and messages (has_current_legal_acceptance). The
-- app shows the new version in <LegalGate> on their next visit: one tick.
-- Live listings stay live.
--
-- Section 16 asks for 30 days' email notice for a MATERIAL change. This one
-- only removes an obligation, so Sai may treat it as non-material; either way
-- tell vendors by email when it goes live.
--
-- Apply together with (or after) 20261219090000 and the code that shows the
-- new text (LEGAL_VERSIONS.vendor_agreement = '2026-12-08').
--
-- Rollback: supabase/rollbacks/20261219090100_vendor_agreement_abn_optional.down.sql

insert into public.legal_document_versions (document, version) values
  ('vendor_agreement', '2026-12-08')
on conflict (document) do update set version = excluded.version, updated_at = now();
