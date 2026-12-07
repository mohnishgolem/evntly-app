-- Read access to production errors for the error auto-fix run (approved by
-- Sai 8 Dec 2026), on the existing read-only role evntly_agent_ro.
-- Left out: user_id and user_agent (who hit the error). message, path and
-- stack are already scrubbed of query strings and tokens by
-- src/lib/error-report.ts before they are stored.
-- The role is created outside main's migrations (20261130110000 on the AI
-- agents branch), so this is a no-op wherever it doesn't exist (local, CI).
-- Rollback: supabase/rollbacks/20261217090000_agent_readonly_error_grants.down.sql (file kept its original name)

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'evntly_agent_ro') then
    grant select (id, created_at, source, fingerprint, message, digest, path, route, stack)
      on public.error_events to evntly_agent_ro;
  end if;
end
$$;
