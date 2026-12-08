-- Rollback for 20261219090100_vendor_agreement_abn_optional: back to the
-- 2026-10-24 Vendor Service Agreement (ABN required). Deploy the matching
-- code (LEGAL_VERSIONS.vendor_agreement = '2026-10-24') at the same time.
--
-- Vendors who accepted only 2026-12-08 (everyone who joined after it went
-- live) will be asked to accept 2026-10-24 again; their 2026-12-08 records
-- stay in legal_consents. Vendors who accepted both are unaffected.

insert into public.legal_document_versions (document, version) values
  ('vendor_agreement', '2026-10-24')
on conflict (document) do update set version = excluded.version, updated_at = now();
