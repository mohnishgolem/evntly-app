# Workstream B: feature flags and activation order

Every flag is **off by default**: with none set, the app behaves exactly as
#109 does today. Turn them on in this order, one step at a time, checking
each before the next. Migrations are applied by Sai only; none has been
applied anywhere.

| Flag (env var = `on`) | PR | Needs first | What it changes |
|---|---|---|---|
| `CLAIM_FUNNEL_EVENTS` | B1 | migration `20261202090000_claim_funnel_events` | records claim_started, auth_completed, profile_enhanced (the DB triggers record ownership_verified and listing_published as soon as the migration is applied) |
| `NEXT_PUBLIC_VISITOR_COOKIE` | B1 | Privacy Policy §8 sentence deployed (in B1) | first-party `evntly_vid` cookie, so server-side funnel steps carry visitor_id. Build-time var: redeploy after setting |
| `PASSWORDLESS_VENDOR_SIGNIN` | B2 | Supabase "Magic link" template pasted (supabase/email-templates/README.md), OTP length 6 | `/become-a-vendor/sign-in` (email code or Google); builder and save page send signed-out vendors there |
| `SINGLE_VENDOR_ENTRY` | B3 | B2 on (recommended) | `/vendor-signup`, vendor sign-up and founding CTAs lead to the builder |
| `CLAIM_THREE_SCREENS` | B4 | `PASSWORDLESS_VENDOR_SIGNIN=on` | claim link: "Looks right: save it as mine" → sign in → confirm & save; step indicator |
| `CLAIM_SAVE_BEFORE_ABN` | B4 | migration `20261203090000_listing_submit_requirements` | listing saved without ABN; ABN on the finish page; submit/approval gated |
| `CLAIM_BUSINESS_EMAIL_VERIFY` | #109 (78aec47, not workstream B) | migrations `20261201100000` and `20261205090000` | business-domain email verification of ownership (see #109) |

Always on (no flag): listing saves geocode the suburb after the response
(behaviour on failure unchanged); bug fixes and guards that can't change an existing
user's path: the onboarding tour stays off on `/become-a-vendor/*` and for a
vendor without a saved listing; the masked-email hint on the save page after
a non-matching verified sign-in; submit and admin approve refuse a listing
without an ABN (none can exist while `CLAIM_SAVE_BEFORE_ABN` is off).

## Order and checks

0. **#109 merged and its migration `20261201100000` applied** (both new
   migrations build on its columns and gates).

1. **Apply `20261202090000_claim_funnel_events`.** Verify:
   ```sql
   select pg_get_constraintdef(oid) like '%auth_completed%' and pg_get_constraintdef(oid) like '%listing_published%' as events_ok
   from pg_constraint where conname = 'funnel_events_event_check';                      -- true
   select count(*) from pg_trigger
   where tgname in ('vendor_listing_drafts_ownership_verified_funnel', 'service_providers_published_funnel')
     and not tgisinternal;                                                              -- 2
   ```
   Then set `CLAIM_FUNNEL_EVENTS=on`. Check a day later:
   `select event, count(*) from funnel_events where event in ('claim_started','auth_completed','profile_enhanced') group by 1;`

2. **Deploy B1 (policy text) and set `NEXT_PUBLIC_VISITOR_COOKIE=on`** (redeploy). Check:
   `select event, count(*) filter (where visitor_id is not null) as with_visitor, count(*) from funnel_events where event in ('account_created','email_confirmed','listing_created') and created_at > now() - interval '7 days' group by 1;`

3. **Paste the Magic link template, set `PASSWORDLESS_VENDOR_SIGNIN=on`.**
   Check by hand: an existing test account and a new address both get an
   email with a 6-digit code and a button; the code signs in on
   `/become-a-vendor/sign-in`; the button on another device lands on the save
   page. No migration.

4. **`SINGLE_VENDOR_ENTRY=on`.** Check: signed out, `/vendor-signup?src=instagram_dm`
   lands on `/become-a-vendor/start?src=instagram_dm`; `/signup` (customer) unchanged.

5. **`CLAIM_THREE_SCREENS=on`.** Check: a prepared-draft claim link shows
   "Looks right: save it as mine" and lands on sign-in.

6. **Apply `20261203090000_listing_submit_requirements`.** Before applying:
   ```sql
   select id, name, status from public.service_providers
   where status in ('draft', 'pending_review') and abn is null and not is_demo;   -- expect 0 rows
   ```
   Verify after:
   ```sql
   select count(*) from pg_proc where proname in ('is_valid_abn', 'listing_submit_blockers', 'enforce_listing_paperwork_on_approval');  -- 3
   select public.is_valid_abn('53004085616') as good, public.is_valid_abn('12345678901') as bad;                                     -- true, false
   select prosrc like '%Add your ABN first%' from pg_proc where proname = 'submit_listing_for_review';                                -- true
   select count(*) from pg_trigger where tgname = 'trg_service_providers_paperwork_gate';                                           -- 1
   ```
   Then set `CLAIM_SAVE_BEFORE_ABN=on`.

7. **`CLAIM_BUSINESS_EMAIL_VERIFY`** (from #109, listed here so the order is
   in one place). Needs `20261201100000` and `20261205090000` applied. Verify:
   ```sql
   select to_regproc('public.business_email_trust') is not null as ok;   -- true
   ```
   Turn on after step 6, or on its own: it doesn't depend on any workstream B flag.

## Turning off
Any flag can be turned off on its own (later flags degrade gracefully:
three-screen without passwordless falls back to the builder review).
Listings saved without an ABN while step 6 was on stay drafts until the
vendor adds one; the finish page asks for it. Database rollbacks:
`supabase/rollbacks/20261202090000_*.down.sql`, `20261203090000_*.down.sql`.
