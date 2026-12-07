do $$
begin
  if exists (select 1 from pg_roles where rolname = 'evntly_agent_ro') then
    revoke select (id, created_at, source, fingerprint, message, digest, path, route, stack)
      on public.error_events from evntly_agent_ro;
  end if;
end
$$;
