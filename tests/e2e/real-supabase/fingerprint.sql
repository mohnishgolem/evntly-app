-- Schema fingerprint (per object kind: count + md5 of name=definition hashes).
-- Ignores SQL comments in functions and parenthesis/whitespace grouping in
-- constraints and policies (a dump reload regroups them; meaning unchanged).
-- Run read-only on production to refresh prod-fingerprint.txt; used by rebuild-staging.sh.
with o as (
  select 'col' k, c.table_name||'.'||c.column_name n, md5(c.data_type||coalesce(c.udt_name,'')||c.is_nullable||coalesce(c.column_default,'')) h
    from information_schema.columns c where c.table_schema='public'
  -- Functions: SQL comment lines ignored (repo files gained comments after production applied them).
  union all select 'fn', p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
      md5((select string_agg(regexp_replace(l.line, '\s*--.*$', ''), E'\n' order by l.i) filter (where l.line !~ '^\s*--')
           from regexp_split_to_table(pg_get_functiondef(p.oid), E'\n') with ordinality l(line, i)))
    from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f'
  union all select 'pol', tablename||'.'||policyname, md5(regexp_replace(cmd||roles::text||coalesce(qual,'')||coalesce(with_check,''), '[()\s]', '', 'g')) from pg_policies where schemaname in ('public','storage')
  union all select 'trg', c.relname||'.'||t.tgname, md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and not t.tgisinternal
  union all select 'con', cl.relname||'.'||co.conname, md5(regexp_replace(pg_get_constraintdef(co.oid), '[()\s]', '', 'g')) from pg_constraint co join pg_class cl on cl.oid=co.conrelid where co.connamespace='public'::regnamespace
  union all select 'idx', tablename||'.'||indexname, md5(indexdef) from pg_indexes where schemaname='public'
  union all select 'tgrant', table_name||'.'||grantee, md5(string_agg(privilege_type, ',' order by privilege_type)) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') group by table_name, grantee
  union all select 'cgrant', table_name||'.'||column_name||'.'||grantee, md5(string_agg(privilege_type, ',' order by privilege_type)) from information_schema.column_privileges where table_schema='public' and grantee in ('anon','authenticated') group by table_name, column_name, grantee
  union all select 'xgrant', p.proname||'('||pg_get_function_identity_arguments(p.oid)||').'||r.rolname, 'x' from pg_proc p cross join pg_roles r where p.pronamespace='public'::regnamespace and r.rolname in ('anon','authenticated') and has_function_privilege(r.oid, p.oid, 'execute')
  union all select 'sgrant', c.relname||'.'||r.rolname, md5(has_sequence_privilege(r.oid, c.oid, 'USAGE')::text||has_sequence_privilege(r.oid, c.oid, 'SELECT')::text||has_sequence_privilege(r.oid, c.oid, 'UPDATE')::text)
    from pg_class c cross join pg_roles r where c.relkind='S' and c.relnamespace='public'::regnamespace and r.rolname in ('anon','authenticated')
  union all select 'rls', relname, md5(relrowsecurity::text||relforcerowsecurity::text) from pg_class where relnamespace='public'::regnamespace and relkind='r'
  union all select 'ext', extname, 'x' from pg_extension
)
select k, count(*) n, md5(string_agg(n||'='||h, '|' order by n)) h from o group by k order by k;
