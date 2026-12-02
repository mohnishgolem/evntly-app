-- Rollback for 20261211090000_recovery_queue_research.sql (drops the research notes).
alter table public.vendor_recovery_queue drop column if exists research;
