#!/bin/zsh
# Rebuild a STAGING (or local rehearsal) Supabase database so it matches
# production, then rehearse the vendor-acquisition release's Day 0.
#
#   TARGET_DB_URL='postgresql://postgres:<password>@db.ksrsjavkfulhznjhexqj.supabase.co:5432/postgres' \
#   TARGET_REF=ksrsjavkfulhznjhexqj \
#   tests/e2e/real-supabase/rebuild-staging.sh [--baseline-only]
#
#   Local rehearsal: TARGET_REF=local TARGET_DB_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres
#
# Never production: refuses the production project ref outright.
# Steps:
#   1. back up the target (schema + data of public, plus auth.users,
#      storage.buckets and storage.objects metadata) to ~/evntly-staging-backups/;
#   2. reset the public schema;
#   3. load production's schema (~/evntly-schema.sql, pg_dump of 25 Nov) and the
#      production migrations applied after that dump (repo files);
#   4. extensions, auth.users triggers, reference rows, production's
#      anon/authenticated grants, storage buckets + policies as in production;
#   5. compare a schema fingerprint with production's (tests/e2e/real-supabase/
#      prod-fingerprint.txt, taken read-only); stop if anything differs;
#   6. staging-only differences: the portfolio upload guard points at the
#      target's own storage URL; pg_cron jobs that make HTTP calls are removed
#      (they would call the production app);
#   7. unless --baseline-only: apply the 7 release migrations in order (Day 0
#      rehearsal), reload PostgREST, and check public.release_readiness().
# psql/pg_dump run inside the local supabase_db_evntly-qa container (Postgres 17).
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${TARGET_DB_URL:?set TARGET_DB_URL}" "${TARGET_REF:?set TARGET_REF (project ref, or local)}"
PROD_REF=pzeosxtdulveuywhmkfe
if [[ "$TARGET_DB_URL" == *"$PROD_REF"* || "$TARGET_REF" == "$PROD_REF" ]]; then echo "REFUSED: that is production." >&2; exit 2; fi
if [[ "$TARGET_REF" == local ]]; then
  [[ "$TARGET_DB_URL" == *"127.0.0.1"* || "$TARGET_DB_URL" == *"localhost"* ]] || { echo "REFUSED: TARGET_REF=local needs a localhost URL." >&2; exit 2; }
  STORAGE_URL="http://127.0.0.1:54321"
else
  [[ "$TARGET_DB_URL" == *"$TARGET_REF"* ]] || { echo "REFUSED: TARGET_DB_URL doesn't contain TARGET_REF." >&2; exit 2; }
  STORAGE_URL="https://$TARGET_REF.supabase.co"
fi
SCHEMA_DUMP="${SCHEMA_DUMP:-$HOME/evntly-schema.sql}"
[[ -f "$SCHEMA_DUMP" ]] || { echo "missing $SCHEMA_DUMP" >&2; exit 2; }
C=supabase_db_evntly-qa
PSQL=(docker exec -i "$C" psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -qAt)
DIR=tests/e2e/real-supabase
STAMP=$(date +%Y%m%d-%H%M%S)

echo "== 1. backup"
mkdir -p "$HOME/evntly-staging-backups"
B="$HOME/evntly-staging-backups/$TARGET_REF-$STAMP"
docker exec "$C" pg_dump "$TARGET_DB_URL" --schema=public --no-owner > "$B-public.sql"
docker exec "$C" pg_dump "$TARGET_DB_URL" --data-only --table=auth.users --table=storage.buckets --table=storage.objects --no-owner > "$B-auth-storage.sql"
"${PSQL[@]}" -c "select 'rows: auth.users=' || (select count(*) from auth.users) || ' storage.objects=' || (select count(*) from storage.objects)"
echo "backup: $B-public.sql, $B-auth-storage.sql"

echo "== 2. reset public schema"
"${PSQL[@]}" <<'SQL'
drop schema if exists public cascade;
create schema public;
grant usage on schema public to postgres, anon, authenticated, service_role;
create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_stat_statements with schema extensions;
create extension if not exists pg_cron;
SQL

echo "== 3. production schema (25 Nov dump) + production migrations applied after it"
# (Default privileges FOR ROLE supabase_admin can only be set by Supabase itself; the project already has them.)
grep -v -E '^(CREATE SCHEMA public;|COMMENT ON SCHEMA public |ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin )' "$SCHEMA_DUMP" | "${PSQL[@]}" >/dev/null
for f in 20261130090000_vendor_listing_drafts 20261130100000_growth_dashboard 20261201090000_founding_facebook_email_sources; do
  echo "   $f"; "${PSQL[@]}" -1 < "supabase/migrations/$f.sql" >/dev/null
done

echo "== 4. auth triggers, reference rows, grants, storage"
"${PSQL[@]}" <<'SQL' >/dev/null
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_deleted on auth.users;
drop trigger if exists on_auth_user_email_change on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_auth_user();
create trigger on_auth_user_deleted after delete on auth.users for each row execute function public.handle_deleted_auth_user();
create trigger on_auth_user_email_change after update of email on auth.users for each row
  when ((old.email)::text is distinct from (new.email)::text) execute function public.sync_profile_email();
SQL
"${PSQL[@]}" -1 < "$DIR/staging-reference-rows.sql" >/dev/null
{ echo "begin;"
  echo "revoke all on all tables in schema public from anon, authenticated;"
  echo "revoke all on all sequences in schema public from anon, authenticated;"
  echo "revoke all on all functions in schema public from anon, authenticated;"
  cat "$DIR/prod-grants.sql"
  echo "commit;"; } | "${PSQL[@]}" >/dev/null
"${PSQL[@]}" -1 < "$DIR/staging-storage.sql" >/dev/null

echo "== 5. schema fingerprint vs production"
"${PSQL[@]}" -F' ' < "$DIR/fingerprint.sql" > "/tmp/evntly-fp-$STAMP.txt"
if ! diff -u "$DIR/prod-fingerprint.txt" "/tmp/evntly-fp-$STAMP.txt"; then
  echo "STOP: the rebuilt schema differs from production (diff above). Nothing else was applied." >&2; exit 1
fi
echo "   identical to production: $(wc -l < "$DIR/prod-fingerprint.txt" | tr -d ' ') object kinds"

echo "== 6. staging-only differences"
"${PSQL[@]}" <<SQL >/dev/null
do \$\$
declare def text;
begin
  for def in select pg_get_functiondef(p.oid) from pg_proc p
             where p.pronamespace = 'public'::regnamespace and pg_get_functiondef(p.oid) like '%https://$PROD_REF.supabase.co/storage/%'
  loop
    execute replace(def, 'https://$PROD_REF.supabase.co/storage/', '$STORAGE_URL/storage/');
  end loop;
end \$\$;
select cron.unschedule(jobid) from cron.job where command ilike '%http%';
SQL
"${PSQL[@]}" -c "select 'functions still naming production storage: ' || count(*) from pg_proc where pronamespace='public'::regnamespace and prosrc like '%$PROD_REF%'"

if [[ "${1:-}" == --baseline-only ]]; then echo "baseline only: done"; exit 0; fi

echo "== 7. Day 0 rehearsal: the 7 release migrations, in order"
for f in 20261201100000_claim_ownership_verification 20261202090000_claim_funnel_events 20261203090000_listing_submit_requirements \
         20261204090000_vendor_discovery 20261205090000_business_email_verification 20261206090000_quote_profile 20261207090000_category_photo_minimum; do
  t0=$(date +%s); "${PSQL[@]}" -1 < "supabase/migrations/$f.sql" >/dev/null; echo "   $f ($(( $(date +%s) - t0 ))s)"
done
"${PSQL[@]}" -c "notify pgrst, 'reload schema'" >/dev/null
"${PSQL[@]}" -c "select public.release_readiness()"
"${PSQL[@]}" -c "select case when (select bool_and(v::boolean) from jsonb_each_text(public.release_readiness()) as t(k, v)) then 'READY: all 7 installed' else 'NOT READY' end"
