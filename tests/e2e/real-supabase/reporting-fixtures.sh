#!/usr/bin/env bash
# Synthetic fixtures with KNOWN answers for the reporting queries:
#   .claude/skills/evntly-acquisition-truth/sql/vendor_kpis.sql
#   docs/vendor-acquisition/claim-first-pilot-scorecard.sql
#   docs/vendor-acquisition/claim-first-pilot-journeys.sql
# Everything runs inside transactions that are ROLLED BACK: nothing is kept.
# Local QA database by default; refuses production.
#   tests/e2e/real-supabase/reporting-fixtures.sh
set -euo pipefail
cd "$(dirname "$0")/../../.."
DB=${DB_CONTAINER:-supabase_db_evntly-qa}
URL=${TARGET_DB_URL:-}
case "$URL" in *pzeosxtdulveuywhmkfe*) echo "Refusing: that is production."; exit 1;; esac
sql() { if [ -n "$URL" ]; then docker exec -i -e U="$URL" "$DB" sh -c 'psql "$U" -qAt -F "|" -v ON_ERROR_STOP=1'; else docker exec -i "$DB" psql -U postgres -qAt -F "|" -v ON_ERROR_STOP=1; fi; }
fail=0
check() { if [ "$2" = "$3" ]; then echo "PASS  $1 ($3)"; else echo "FAIL  $1: expected $2, got $3"; fail=1; fi; }

H() { printf "encode(extensions.digest('%s', 'sha256'), 'hex')" "$1"; }
# Fixed ids.
STAFF=00000000-0000-4000-8000-0000000f0001
K=(00000000-0000-4000-8000-0000000f0a01 00000000-0000-4000-8000-0000000f0a02 00000000-0000-4000-8000-0000000f0a03 00000000-0000-4000-8000-0000000f0a04 00000000-0000-4000-8000-0000000f0a05 00000000-0000-4000-8000-0000000f0a06)
P=(00000000-0000-4000-8000-0000000f0b01 00000000-0000-4000-8000-0000000f0b02 00000000-0000-4000-8000-0000000f0b03 00000000-0000-4000-8000-0000000f0b04 00000000-0000-4000-8000-0000000f0b05 00000000-0000-4000-8000-0000000f0b06 00000000-0000-4000-8000-0000000f0b07 00000000-0000-4000-8000-0000000f0b08)
V=(00000000-0000-4000-8000-0000000f0c01 00000000-0000-4000-8000-0000000f0c02 00000000-0000-4000-8000-0000000f0c03 00000000-0000-4000-8000-0000000f0c04 00000000-0000-4000-8000-0000000f0c05 00000000-0000-4000-8000-0000000f0c06 00000000-0000-4000-8000-0000000f0c07 00000000-0000-4000-8000-0000000f0c08)

# Fixtures bypass app triggers (owner sync, legal and approval gates): they
# describe END STATES the app already produces, so the queries are tested alone.
FIX_COMMON="set local session_replication_role = replica;
insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data) values ('$STAFF', 'fixture-staff@evntly-fixture.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}') on conflict do nothing;"

kpi_fixtures() { cat <<SQL
$FIX_COMMON
insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data) values
  ('${K[0]}', 'k1@fixture-mail.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
  ('${K[1]}', 'k2@fixture-mail.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
  ('${K[2]}', 'k3@fixture-mail.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
  ('${K[3]}', 'k4@fixture.example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
  ('${K[4]}', 'k5@fixture-mail.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}'),
  ('${K[5]}', 'k6@fixture-mail.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}');
insert into public.users (id, email, role) select id, email, 'vendor' from auth.users where id in ('${K[0]}','${K[1]}','${K[2]}','${K[3]}','${K[4]}','${K[5]}')
  on conflict (id) do update set role = 'vendor';
insert into public.service_providers (id, name, service_type, owner_user_id, status, postcode, is_demo) values
  ('fx-k1', 'Fixture Sydney Florals',   'florist', '${K[0]}', 'approved',       '2010', false),
  ('fx-k2', 'Fixture Nowhere Florals',  'florist', '${K[1]}', 'approved',       null,   false),
  ('fx-k3', 'Fixture Melbourne Florals','florist', '${K[2]}', 'approved',       '3000', false),
  ('fx-k4', 'Fixture Test-domain Co',   'florist', '${K[3]}', 'approved',       '2000', false),
  ('fx-k5', 'Fixture Demo Florals',     'florist', '${K[4]}', 'approved',       '2000', true),
  ('fx-k6', 'Fixture Parramatta Cakes', 'florist', '${K[5]}', 'pending_review', '2150', false);
-- (beta_applications allows one row per account and per business, so
-- duplicate applications can't occur; repeated invitations can, below.)
insert into public.beta_applications (user_id, provider_id, status, source) values ('${K[0]}', 'fx-k1', 'approved', 'direct_outreach');
insert into public.portfolio_items (provider_id, owner_email, media_type, media_url)
  select 'fx-k1', 'k1@fixture-mail.com.au', 'image', 'https://fixture.invalid/' || g from generate_series(1, 3) g;
insert into public.vendor_packages (provider_id, name, price_cents, active)
  values ('fx-k1', 'Fixture package', 10000, true);
-- K1 was invited twice: an old revoked invitation and the claimed one. K6 claimed, not verified.
insert into public.vendor_listing_drafts (token_hash, origin, data, email, email_source, claimed_by, claimed_at, revoked_at, provider_id, ownership_method, ownership_code, ownership_verified_at, created_by, permission_note, permission_at) values
  ($(H fx-k1a), 'assisted', '{}', 'k1@fixture-mail.com.au', 'owner_provided', '${K[0]}', now() - interval '9 days', now() - interval '8 days', null, 'email_match', null, now() - interval '9 days', '$STAFF', 'Fixture: synthetic permission', now()),
  ($(H fx-k1b), 'assisted', '{}', 'k1@fixture-mail.com.au', 'owner_provided', '${K[0]}', now() - interval '2 days', null, 'fx-k1', 'email_match', null, now() - interval '2 days', '$STAFF', 'Fixture: synthetic permission', now()),
  ($(H fx-k6), 'assisted', '{}', null, null, '${K[5]}', now() - interval '1 day', null, 'fx-k6', 'channel_code', 'ABCDEF', null, '$STAFF', 'Fixture: synthetic permission', now());
insert into public.vendor_prospects (business_name, stage, do_not_contact, do_not_contact_at) values
  ('Fixture Blooms', 'interested', false, null),
  ('QA Fixture Blooms', 'interested', false, null), ('Fixture Lights', 'interested', true, now());
SQL
}

kpis_once() { cat .claude/skills/evntly-acquisition-truth/sql/vendor_kpis.sql; }
out=$( { echo "begin;"; echo "\\echo BEFORE"; kpis_once; kpi_fixtures; echo "\\echo AFTER"; kpis_once; echo "rollback;"; } | sql 2>&1 || true )
if echo "$out" | grep -q ERROR; then echo "$out" | grep ERROR | head -3; exit 1; fi
before=$(echo "$out" | sed -n '/^BEFORE$/,/^AFTER$/p' | grep '|')
after=$(echo "$out" | sed -n '/^AFTER$/,$p' | grep '|')
delta() { local b a; b=$(echo "$before" | awk -F'|' -v m="$1" '$1==m{print $3}'); a=$(echo "$after" | awk -F'|' -v m="$1" '$1==m{print $3}'); echo $((a - b)); }
echo "vendor_kpis.sql (change caused by the fixtures):"
check "interested prospects: QA and do-not-contact excluded (names are unique in the table)" 1 "$(delta 'interested')"
check "vendor accounts: test-domain account excluded" 5 "$(delta 'vendor accounts')"
check "claimed + verified accounts: re-invited business once" 1 "$(delta 'claimed + ownership verified')"
check "claimed, not yet verified" 1 "$(delta 'claimed, ownership NOT yet verified')"
check "submitted businesses: demo + test listings excluded" 4 "$(delta 'submitted (pending review or approved)')"
check "published businesses" 3 "$(delta 'published (approved)')"
check "KPI published Sydney (no-postcode NOT counted)" 1 "$(delta 'KPI: published, Sydney postcode')"
check "published outside Sydney" 1 "$(delta 'published, postcode outside Sydney')"
check "published, location unknown (reported separately)" 1 "$(delta 'published, location unknown (no postcode)')"
check "optimised (3+ photos)" 1 "$(delta 'optimised (published + 3+ photos)')"
check "legacy completed kept (3 photos + package)" 1 "$(delta 'legacy completed (pre 2 Dec: approved + 3 photos + package)')"

# --- Pilot scorecard: 8 selected businesses, every path. T0 = 30 h ago. ---
T0="(now() - interval '30 hours')"
at() { echo "($T0 + interval '$1 hours')"; }
pilot_fixtures() { cat <<SQL
$FIX_COMMON
delete from public.funnel_events where event in ('code_failed', 'photo_failed'); -- rolled back: isolates the window
insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data)
  select ('00000000-0000-4000-8000-0000000f0d0' || g)::uuid, 'p' || g || '@fixture-mail.com.au', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}' from generate_series(1, 8) g;
insert into public.vendor_prospects (id, business_name, stage, replied_at) values
  ('${P[0]}', 'Pilot One',   'interested', $(at 0)),
  ('${P[1]}', 'Pilot Two',   'interested', $(at 0)),
  ('${P[2]}', 'Pilot Three', 'interested', $(at 0)),
  ('${P[3]}', 'Pilot Four',  'interested', $(at 0)),
  ('${P[4]}', 'Pilot Five',  'interested', $(at 0)),
  ('${P[5]}', 'Pilot Six',   'interested', null),
  ('${P[6]}', 'Pilot Seven', 'interested', $(at 0)),
  ('${P[7]}', 'Pilot Eight', 'interested', $(at 0));
insert into public.service_providers (id, name, service_type, owner_user_id, status) values
  ('fx-p1', 'Pilot One',   'florist', '00000000-0000-4000-8000-0000000f0d01', 'approved'),
  ('fx-p2', 'Pilot Two',   'florist', '00000000-0000-4000-8000-0000000f0d02', 'pending_review'),
  ('fx-p3', 'Pilot Three', 'florist', '00000000-0000-4000-8000-0000000f0d03', 'draft'),
  ('fx-p8', 'Pilot Eight', 'florist', '00000000-0000-4000-8000-0000000f0d08', 'draft');
insert into public.vendor_listing_drafts (prospect_id, token_hash, origin, data, email, email_source, link_sent_at, claim_opened_at, claimed_by, claimed_at, ownership_method, ownership_verified_at, provider_id, visitor_id, created_at, created_by, permission_note, permission_at, ownership_code) values
  -- P1: re-invited (an older, never-opened draft), then email-first all the way to published
  ('${P[0]}', $(H fx-p1a), 'assisted', '{}', 'p1@fixture-mail.com.au', 'owner_provided', $(at -20), null, null, null, null, null, null, null, $(at -20), '$STAFF', 'Fixture: synthetic permission', now(), null),
  ('${P[0]}', $(H fx-p1b), 'assisted', '{}', 'p1@fixture-mail.com.au', 'owner_provided', $(at 1), $(at 1.5), '00000000-0000-4000-8000-0000000f0d01', $(at 2), 'email_match', $(at 2), 'fx-p1', '${V[0]}', $(at 1), '$STAFF', 'Fixture: synthetic permission', now(), null),
  -- P2: email-first, a code failure then claimed, a photo failure then submitted; sent back once; asked us to set up
  ('${P[1]}', $(H fx-p2), 'assisted', '{}', 'p2@fixture-mail.com.au', 'owner_provided', $(at 1), $(at 3), '00000000-0000-4000-8000-0000000f0d02', $(at 4), 'email_match', $(at 4), 'fx-p2', '${V[1]}', $(at 1), '$STAFF', 'Fixture: synthetic permission', now(), null),
  -- P3: no email given: channel-code fallback, claimed, NOT verified yet, manual code sent
  ('${P[2]}', $(H fx-p3), 'assisted', '{}', null, null, $(at 1), $(at 5), '00000000-0000-4000-8000-0000000f0d03', $(at 6), 'channel_code', null, 'fx-p3', '${V[2]}', $(at 1), '$STAFF', 'Fixture: synthetic permission', now(), 'ABCDEF'),
  -- P4: no email, opened, code failure, never claimed (BLOCKING)
  ('${P[3]}', $(H fx-p4), 'assisted', '{}', null, null, $(at 1), $(at 5), null, null, null, null, null, '${V[3]}', $(at 1), '$STAFF', 'Fixture: synthetic permission', now(), null),
  -- P5: gave email, invited, never opened; asked for a new link
  ('${P[4]}', $(H fx-p5), 'assisted', '{}', 'p5@fixture-mail.com.au', 'owner_provided', $(at 1), null, null, null, null, null, null, null, $(at 1), '$STAFF', 'Fixture: synthetic permission', now(), null),
  -- P6, P7: interested, never gave an email, never invited (no draft)
  -- P8: email-first claimed, photo failure, not submitted (BLOCKING)
  ('${P[7]}', $(H fx-p8), 'assisted', '{}', 'p8@fixture-mail.com.au', 'owner_provided', $(at 1), $(at 7), '00000000-0000-4000-8000-0000000f0d08', $(at 8), 'email_match', $(at 8), 'fx-p8', '${V[7]}', $(at 1), '$STAFF', 'Fixture: synthetic permission', now(), null);
insert into public.beta_applications (user_id, provider_id, status, source, submitted_at, decided_at, admin_note, created_at) values
  ('00000000-0000-4000-8000-0000000f0d01', 'fx-p1', 'approved',      'direct_outreach', $(at 5),  $(at 29), null, $(at 5)),
  ('00000000-0000-4000-8000-0000000f0d02', 'fx-p2', 'submitted',     'direct_outreach', $(at 10), $(at 9.5), null, $(at 9));
-- P2 was sent back once (review audit log), then resubmitted.
insert into public.admin_audit_log (action, target_table, target_id, old_value, new_value, created_at)
  select 'founding_application', 'beta_applications', id::text, '{"status":"submitted"}', '{"status":"needs_changes","note":"Fixture: photo is a stock image"}', $(at 9.5)
  from public.beta_applications where provider_id = 'fx-p2';
insert into public.listing_setup_requests (provider_id, user_id, services, photo_permission) values ('fx-p2', '00000000-0000-4000-8000-0000000f0d02', 'Fixture: please add my photos', true);
insert into public.vendor_listing_draft_events (draft_id, action, created_at)
  select id, 'code_sent', $(at 6.5) from public.vendor_listing_drafts where token_hash = $(H fx-p3)
  union all select id, 'link_requested', $(at 20) from public.vendor_listing_drafts where token_hash = $(H fx-p5);
insert into public.funnel_events (event, visitor_id, created_at) values
  ('code_failed', '${V[1]}', $(at 3.5)), ('photo_failed', '${V[1]}', $(at 8)),
  ('code_failed', '${V[3]}', $(at 5.5)),
  ('photo_failed', '${V[7]}', $(at 9)),
  ('code_failed', 'fixture-stranger-browser', $(at 2));
SQL
}
COHORT=$(printf "('%s'::uuid), " "${P[@]}"); COHORT=${COHORT%, }
fill() { sed "s|    (null::uuid) -- replace with .*|    $COHORT|" "$1"; }
out=$( { echo "begin;"; pilot_fixtures; echo "\\echo SCORECARD"; fill docs/vendor-acquisition/claim-first-pilot-scorecard.sql; echo "\\echo JOURNEYS"; fill docs/vendor-acquisition/claim-first-pilot-journeys.sql; echo "rollback;"; } | sql 2>&1 || true )
if echo "$out" | grep -q ERROR; then echo "$out" | grep ERROR | head -3; exit 1; fi
sc=$(echo "$out" | sed -n '/^SCORECARD$/,/^JOURNEYS$/p' | grep '|')
row() { echo "$sc" | awk -F'|' -v m="$1" '$1==m{print $2"/"$3"|"$4"|"$5}'; }
echo "claim-first-pilot-scorecard.sql (vendors/out of|pct|median hours):"
check "selected, includes the 2 never invited"             "8/8|100|"  "$(row 'selected interested businesses')"
check "interest -> email (counts the ones who never gave one)" "4/8|50|" "$(row 'gave an email (interest -> email)')"
check "invited"                                            "6/8|75|"   "$(row 'got an invitation link')"
check "opened (of invited)"                                "5/6|83|"   "$(row 'opened the link')"
check "claimed, all paths"                                 "4/8|50|"   "$(row 'claimed (all paths)')"
check "email-first claims (of those who gave email)"       "3/4|75|"   "$(row 'claimed via email-first (owner gave email)')"
check "channel-code claims (of invited without email)"     "1/2|50|"   "$(row 'claimed via channel-code fallback')"
check "verified vs claimed"                                "3/4|75|"   "$(row 'claimed, ownership verified')"
check "unverified vs claimed"                              "1/4|25|"   "$(row 'claimed, ownership NOT verified')"
check "claim -> submission"                                "2/4|50|"   "$(row 'submitted (claim -> submission)')"
check "submission -> publication"                          "1/2|50|"   "$(row 'published (submission -> publication)')"
check "sent back / rejected"                               "1/2|50|"   "$(row 'sent back or rejected at review')"
check "staff per unique vendor"                            "3/6|50|"   "$(row 'needed staff (unique vendors)')"
check "re-invited counted once"                            "1/6|17|"   "$(row 're-invited (more than one draft)')"
check "finished without help (P1 only; P2 asked for setup)" "1/6|17|"   "$(row 'finished without our help (submitted, no staff)')"
check "code failure recovered"                             "1/5|20|"   "$(row 'code failure, recovered (claimed later)')"
check "code failure blocking"                              "1/5|20|"   "$(row 'code failure, BLOCKING (never claimed)')"
check "photo failure recovered"                            "1/4|25|"   "$(row 'photo failure, recovered (submitted later)')"
check "photo failure blocking"                             "1/4|25|"   "$(row 'photo failure, BLOCKING (not submitted)')"
check "unattributed failure"                               "1/|"       "$(row 'unattributed claim-first failures since pilot start (events)' | cut -d'|' -f1-2)"
check "missing interest timestamp counted"                 "1/8|13|"   "$(row 'interest timestamp missing (replied_at)')"
check "median interest -> claim (2,4,6,8 h)"               "4/||5.0"   "$(row 'median hours interest -> claim')"
check "median claim -> submission (3, 6 h)"               "2/||4.5"   "$(row 'median hours claim -> submission')"
check "median submission -> publication (24 h)"           "1/||24.0"  "$(row 'median hours submission -> publication')"
js=$(echo "$out" | sed -n '/^JOURNEYS$/,$p' | grep '|')
echo "claim-first-pilot-journeys.sql:"
check "one row per selected business"                      8 "$(echo "$js" | wc -l | tr -d ' ')"
check "Pilot Four stopped at 'opened, not claimed'"        "3 opened link, not claimed" "$(echo "$js" | awk -F'|' '$1=="Pilot Four"{print $2}')"
check "Pilot Six: no invitation yet"                       "0 interested, no invitation yet" "$(echo "$js" | awk -F'|' '$1=="Pilot Six"{print $2}')"
check "Pilot Two failures attributed"                      "code_failed x1, photo_failed x1" "$(echo "$js" | awk -F'|' '$1=="Pilot Two"{print $10}')"
check "Pilot Two sent-back reason from the review log"      "Fixture: photo is a stock image" "$(echo "$js" | awk -F'|' '$1=="Pilot Two"{print $11}')"

# Empty cohort: no division by zero, no error.
emp=$( { echo "begin;"; cat docs/vendor-acquisition/claim-first-pilot-scorecard.sql; echo "rollback;"; } | sql 2>&1 || true )
check "empty cohort runs (zero denominators -> null pct)" "0/0|" "$(echo "$emp" | awk -F'|' '$1=="selected interested businesses"{print $2"/"$3"|"$4}')"

[ "$fail" = 0 ] && echo "All reporting fixture checks passed." || { echo "Reporting fixture checks FAILED."; exit 1; }
