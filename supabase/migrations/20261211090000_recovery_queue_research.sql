-- Phase 4c (approved by Sai 2 Dec 2026): a recovery-pack row can carry
-- research a person did from PUBLIC pages (description in our words, service
-- areas, an ABN with where it was seen, packages WITHOUT prices, source URLs).
-- It feeds the research preview as evidence; an admin reviews the preview and
-- records the owner's yes before any draft or link exists. Additive.
-- The app writes this column on import, so apply it before deploying the PR.
-- Rollback: supabase/rollbacks/20261211090000_recovery_queue_research.down.sql

alter table public.vendor_recovery_queue
  add column if not exists research jsonb
  check (research is null or (jsonb_typeof(research) = 'object' and octet_length(research::text) <= 16000));
