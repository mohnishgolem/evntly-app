#!/usr/bin/env bash
# Database-level proof that one claim makes exactly one listing, even when
# several saves arrive at the same moment (double tap, two tabs, two phones).
#
#   tests/e2e/real-supabase/claim-concurrency.sh            # local QA database
#   TARGET_DB_URL=... tests/e2e/real-supabase/claim-concurrency.sh   # staging
#
# Synthetic account only (conc@example.test); everything it creates is removed
# at the end. Refuses the production project.
set -euo pipefail
DB=${DB_CONTAINER:-supabase_db_evntly-qa}
URL=${TARGET_DB_URL:-}
case "$URL" in *pzeosxtdulveuywhmkfe*) echo "Refusing: that is production."; exit 1;; esac
U=00000000-0000-4000-8000-00000000c0c0
N=${N:-$([ -n "$URL" ] && echo 12 || echo 8)}  # staging pooler allows 15 sessions

sql() { if [ -n "$URL" ]; then docker exec -i -e U="$URL" "$DB" sh -c 'psql "$U" -qAt -v ON_ERROR_STOP=1'; else docker exec -i "$DB" psql -U postgres -qAt -v ON_ERROR_STOP=1; fi; }

reset() {
  sql <<SQL
delete from public.vendor_listing_draft_events where draft_id in (select id from public.vendor_listing_drafts where claimed_by = '$U');
delete from public.vendor_listing_drafts where claimed_by = '$U';
delete from public.service_providers where owner_user_id::text = '$U';
SQL
# The account and its consent records stay (consent is append-only by design).
}

setup() {
  reset
  sql <<SQL
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values ('$U', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'conc@example.test', now(), '{}', now(), now())
  on conflict (id) do nothing;
insert into public.users (id, email, role) values ('$U', 'conc@example.test', 'vendor')
  on conflict (id) do update set role = 'vendor';
insert into public.vendor_listing_drafts (token_hash, origin, data, claimed_by, claimed_at, ownership_verified_at, ownership_method, campaign, permission_note, permission_at)
  values (encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), 'self', '{"name":"Concurrency Probe"}', '$U', now(), now(), 'email_match', 'qa-concurrency', 'synthetic concurrency test', now());
select public.has_current_legal_acceptance('$U', 'vendor_fee_schedule') as signed \\gset
\\if :signed
\\else
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$U","role":"authenticated"}', true);
select public.record_legal_acceptance(array['customer_terms','privacy_policy','cancellation_policy','vendor_agreement','vendor_fee_schedule'], 'vendor_onboarding');
commit;
\\endif
SQL
}

# Saved as the signed-in vendor, exactly as the app does (RLS, legal gate and
# owner triggers all apply).
INS="begin; set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', true);
insert into public.service_providers (name, service_type, owner_email) values ('Concurrency Probe', 'photographer', 'conc@example.test');
commit;"

check() {
  local label=$1
  local got
  got=$(sql <<SQL
select (select count(*) from public.service_providers where owner_user_id::text = '$U')
  || '|' || (select count(*) from public.vendor_listing_drafts d join public.service_providers p on p.id::text = d.provider_id
             where d.claimed_by = '$U' and p.owner_user_id::text = '$U');
SQL
)
  if [ "$got" = "1|1" ]; then echo "PASS  $label: exactly one listing, linked to the claim"; else echo "FAIL  $label: listings|linked = $got"; FAILED=1; fi
}

FAILED=0
trap 'reset >/dev/null 2>&1 || true' EXIT

# 1. N saves released at the same instant.
setup
at=$(sql <<<"select extract(epoch from clock_timestamp())::numeric + 2;")
pids=()
for i in $(seq "$N"); do
  ( sql <<SQL >/dev/null 2>"/tmp/conc-$$-$i.err" || true
select pg_sleep(greatest(0, $at - extract(epoch from clock_timestamp())::numeric));
$INS
SQL
  ) & pids+=($!)
done
wait "${pids[@]}"
refused=$(cat /tmp/conc-$$-*.err 2>/dev/null | grep -c "just been saved" || true)
other=$(cat /tmp/conc-$$-*.err 2>/dev/null | grep -iE "error|fatal" | grep -v "just been saved" | sort -u || true)
[ -z "$other" ] || { echo "      unexpected errors:"; echo "$other" | sed 's/^/        /'; }
rm -f /tmp/conc-$$-*.err
check "$N simultaneous saves ($refused refused with the 'just been saved' message)"

# 2. Overlapping transactions: the first save is still open when the second arrives.
setup
HOLD=${INS%commit;}
( sql <<SQL >/dev/null
$HOLD
select pg_sleep(3);
commit;
SQL
) & A=$!
sleep 1
second=$(sql <<<"$INS" 2>&1 || true)
wait $A
case "$second" in *"just been saved"*) echo "      second save refused while the first was still saving";; esac
check "save arriving while another is mid-transaction"

# 3. A save after the claim was revoked (cancelled invitation) links nothing.
setup
sql <<<"update public.vendor_listing_drafts set revoked_at = now() where claimed_by = '$U';"
sql <<<"$INS" >/dev/null
linked=$(sql <<<"select count(*) from public.vendor_listing_drafts where claimed_by = '$U' and provider_id is not null;")
if [ "$linked" = "0" ]; then echo "PASS  revoked claim: listing not linked to the cancelled invitation"; else echo "FAIL  revoked claim linked ($linked)"; FAILED=1; fi

[ "$FAILED" = 0 ] && echo "All concurrency checks passed." || { echo "Concurrency checks FAILED."; exit 1; }
