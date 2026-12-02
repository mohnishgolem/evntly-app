#!/usr/bin/env bash
# What happens to vendors who already saved or submitted under claim-first if
# the 20261208090000_claim_first migration is rolled back?
#
#   tests/e2e/real-supabase/claim-rollback-impact.sh            # local QA database
#   TARGET_DB_URL=... tests/e2e/real-supabase/claim-rollback-impact.sh   # staging
#
# Runs the real rollback file INSIDE A TRANSACTION and undoes it at the end,
# so the database is left exactly as it was. Synthetic account only
# (rollback@example.test). Refuses production.
set -euo pipefail
cd "$(dirname "$0")/../../.."
DB=${DB_CONTAINER:-supabase_db_evntly-qa}
URL=${TARGET_DB_URL:-}
case "$URL" in *pzeosxtdulveuywhmkfe*) echo "Refusing: that is production."; exit 1;; esac
U=00000000-0000-4000-8000-00000000c0c1
EMAIL=rollback@example.test

sql() { if [ -n "$URL" ]; then docker exec -i -e U="$URL" "$DB" sh -c 'psql "$U" -qAt -v ON_ERROR_STOP=1'; else docker exec -i "$DB" psql -U postgres -qAt -v ON_ERROR_STOP=1; fi; }
AS_VENDOR="set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', true);"

cleanup() {
  sql <<SQL >/dev/null
delete from public.funnel_events where visitor_id = 'rollback-probe';
delete from public.vendor_listing_draft_events where draft_id in (select id from public.vendor_listing_drafts where claimed_by = '$U');
delete from public.vendor_listing_drafts where claimed_by = '$U';
delete from public.portfolio_items where provider_id in (select id from public.service_providers where owner_user_id::text = '$U');
delete from public.service_providers where owner_user_id::text = '$U';
SQL
}
trap 'cleanup || true' EXIT
cleanup

# A vendor who claimed, saved a photographer listing with ONE photo (allowed
# by claim-first; the old rule wanted 3) and submitted it for review.
sql <<SQL >/dev/null
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values ('$U', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '$EMAIL', now(), '{}', now(), now())
  on conflict (id) do nothing;
insert into public.users (id, email, role) values ('$U', '$EMAIL', 'vendor') on conflict (id) do update set role = 'vendor';
select public.has_current_legal_acceptance('$U', 'vendor_fee_schedule') as signed \gset
\if :signed
\else
begin; $AS_VENDOR
select public.record_legal_acceptance(array['customer_terms','privacy_policy','cancellation_policy','vendor_agreement','vendor_fee_schedule'], 'vendor_onboarding');
commit;
\endif
insert into public.vendor_listing_drafts (token_hash, origin, data, claimed_by, claimed_at, ownership_verified_at, ownership_method, campaign)
  values (encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), 'self', '{"name":"Rollback Probe"}', '$U', now(), now(), 'email_match', 'claim-first-pilot');
begin; $AS_VENDOR
insert into public.service_providers (name, service_type, owner_email) values ('Rollback Probe', 'photographer', '$EMAIL');
commit;
insert into public.portfolio_items (provider_id, owner_email, media_type, media_url)
  select id, '$EMAIL', 'image', 'https://example.test/one.jpg' from public.service_providers where owner_user_id::text = '$U';
update public.service_providers set status = 'pending_review' where owner_user_id::text = '$U';
insert into public.funnel_events (event, visitor_id) values ('claim_saved', 'rollback-probe');
insert into public.vendor_listing_draft_events (draft_id, action)
  select id, 'link_requested' from public.vendor_listing_drafts where claimed_by = '$U';
-- A cancelled claim next to a new open one on another account-shaped row.
insert into public.vendor_listing_drafts (token_hash, origin, data, claimed_by, claimed_at, revoked_at, campaign)
  values (encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), 'self', '{"name":"Rollback Probe old"}', '$U', now() - interval '1 day', now(), 'qa-rollback');
SQL

out=$( { cat <<SQL
begin;
select 'consents_before=' || count(*) from public.legal_consents where user_id::text = '$U';
SQL
cat supabase/rollbacks/20261208090000_claim_first.down.sql
cat <<SQL
select 'listing=' || status || '|photos=' || (select count(*) from public.portfolio_items pi where pi.provider_id = sp.id)
  from public.service_providers sp where owner_user_id::text = '$U';
select 'consents_after=' || count(*) from public.legal_consents where user_id::text = '$U';
select 'archived_funnel=' || count(*) from archive.claim_first_funnel_events where visitor_id = 'rollback-probe';
select 'archived_link_requests=' || count(*) from archive.claim_first_draft_events e join public.vendor_listing_drafts d on d.id = e.draft_id where d.claimed_by = '$U';
select 'min_photos_photographer=' || public.min_photos_for('photographer');
savepoint try_approve;
\set ON_ERROR_STOP 0
update public.service_providers set status = 'approved' where owner_user_id::text = '$U';
\set ON_ERROR_STOP 1
rollback to savepoint try_approve;
rollback;
select 'after_undo_min_photos=' || public.min_photos_for('photographer');
SQL
} | sql 2>&1 )

echo "$out" | grep -E "=|ERROR|NOTICE" | grep -v '^{"sub' | sed 's/^/  /'
fail=0
want() { if echo "$out" | grep -q -- "$1"; then echo "PASS  $2"; else echo "FAIL  $2"; fail=1; fi; }
want "listing=pending_review|photos=1"   "submitted 1-photo listing survives the rollback untouched"
c_before=$(echo "$out" | sed -n 's/^consents_before=//p'); c_after=$(echo "$out" | sed -n 's/^consents_after=//p')
[ -n "$c_before" ] && [ "$c_before" = "$c_after" ] && echo "PASS  consent records unchanged ($c_after)" || { echo "FAIL  consent records changed ($c_before -> $c_after)"; fail=1; }
want "archived_funnel=1"                 "claim-first funnel events archived, not lost"
want "archived_link_requests=1"          "'new link' requests archived, not lost"
want "min_photos_photographer=3"         "old 3-photo rule is back after rollback"
want "needs at least 3 photos"           "EXPECTED LIMITATION: approving the 1-photo listing is blocked after rollback (add photos or re-apply)"
want "after_undo_min_photos=1"           "test transaction undone: database back to the claim-first state"
[ "$fail" = 0 ] && echo "Rollback impact checks passed." || { echo "Rollback impact checks FAILED."; exit 1; }
