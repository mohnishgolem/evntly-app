# Vendor acquisition release: GO / NO-GO (1 Dec 2026)

## Decision: **NO-GO today. GO once the 3 items below are done** (about an hour of your time, no code changes expected)

The code, the database migrations, the deploy gate and the rollback are ready and tested on a database rebuilt to match production exactly. What's missing is evidence only you can produce or authorise: hosted staging, real phones, and one Supabase setting.

| # | Must happen before Day 0 | Why it blocks | Who |
|---|---|---|---|
| 1 | **Hosted staging rebuilt and the integrated app deployed there**, then the staging checklist (§6) run once | You asked for hosted staging results; everything ran on a local stack that is schema-identical to production, not on hosted Supabase/Vercel. I need the staging **session-pooler connection string** and **service-role key** in a local file (I never print it) and your go-ahead for how the app is deployed to staging (§6). | You, then me |
| 2 | **Real devices**: your iPhone (Safari), an Android phone (Chrome), and the real Instagram and Facebook app browsers, on staging | Emulated profiles ran on real WebKit 27.2 and real Chrome 157 engines; real handsets and the real in-app browsers weren't available to me | You (15 min, checklist §6) |
| 3 | **Supabase → Auth → Email templates → Magic link**: paste the template from `supabase/email-templates/README.md` (contains `{{ .Token }}`), OTP length 6 | Without it, a returning vendor on a new device gets a link but no code (seen on the test stack); needed before `PASSWORDLESS_VENDOR_SIGNIN=on` | You |

Everything else in the release sequence (`RELEASE-HANDOVER.md`) can then run as written: **all 7 migrations first, then the PRs in order; flags afterwards**.

## 0. Update 1 Dec, 15:37: hosted staging database rebuilt

Hosted staging (`ksrsjavkfulhznjhexqj`) rebuilt with `rebuild-staging.sh`: backed up first (`~/evntly-staging-backups/ksrsjavkfulhznjhexqj-20261201-153654-*.sql`), production schema + #110, schema fingerprint **identical to production on 12 object kinds**, then the 7 migrations in order (0–2 s each): `READY: all 7 installed`. The deploy gate run against hosted staging over its public API: `OK: all 8 release migrations are installed`. **App on staging:** Vercel **preview** `dpl_3hv1g7vp3xu1XS1H2hJz9dT8NCaw`, https://evntly-r9d3fyhaz-mohnishgolems-projects.vercel.app (behind Vercel login), built from a clean export of `71a4a38` with staging's URL/keys and all 8 flags on (`target: null`, not production). Staging's API logs show the deployment's server requests; no production project ref or production vendor names in its pages or browser code. (An earlier preview, `evntly-9xqxvkvze…`, had the flags off by a shell quoting mistake; ignore it.)

**Release journey on hosted staging (all flags, real WebKit + Chrome, 4 profiles): 72/74.** Every functional check passed on all four profiles: claim → sign-in → save (ABN later) → code refused before sent → code verified → ABN → real photo uploads to hosted Storage → description → quote details (private range not public: UI, public API, table) → submit → approve → public page; storage permissions (anon/other vendor can't delete or upload), deletion removes the file, interrupted in-app sign-in reopened in Safari, expired link, session recovery. The 2 misses are "no page errors" on the two WebKit profiles: background page prefetches blocked by **Vercel's preview login** (Deployment Protection), which real vendors never see. Differences from the local run, by necessity: hosted Supabase's built-in mailer only sends to the team's addresses (~2/hour) and rejects `.test`, so the test signs in by an admin-generated email link through the app's own `/auth/confirm` page (accounts `@example.com`); the emailed 6-digit code is covered by the local runs and the phone check. The access probes need the staging JWT secret and weren't run on hosted; staging's grants, policies and RLS are fingerprint-identical to the local stack where they passed 50/50 and 39/39.

Item 1 is done. Staging auth settings applied 1 Dec 19:27 with `tests/e2e/real-supabase/set-staging-auth.sh` (Management API, staging only, backup in `~/evntly-staging-backups/`): Site URL and `/**` redirect = the preview URL above, OTP length 6, expiry 3600 s, Confirm signup / Magic link / Reset password templates with `{{ .Token }}` and `{{ .SiteURL }}/auth/confirm` links. Next: the phone checks (item 2) on that URL.

Item 3 is done. Sai pasted the production Magic link template by hand on 1 Dec (subject "Your Evntly sign-in code", body from `supabase/email-templates/README.md` with `{{ .Token }}` and the evntlyapp.com `type=email` link) and checked OTP length 6, expiry ≤ 3600 s; Confirm signup already had the code and `/auth/confirm` link. Not read back by Claude (no production auth-config access); first live check is a returning vendor's sign-in after release. `set-production-magic-link.sh` is kept for next time (needs a token with Auth read/write).

**Only item 2 (phone checks on staging) remains.**

## 1. What changed today that matters

- **#110 went live in production this morning** (drafts across browsers, admin claim links for self drafts, its own migration). All release branches now contain it. The merge surfaced and fixed:
  - a real regression: after this release, #110's "save your draft from another browser" would have been refused (`forbidden`); the database now allows the account the draft was linked to;
  - a migration version clash: B1's funnel migration is renumbered `20261202100000` (`20261202090000` is #110's).
- **Deploy gate built** (merging to `main` auto-deploys): a production build fails unless all 7 migrations (and #110's) are installed. Verified against production today: `BLOCKED, 7 missing`; against the rehearsed database: `OK`.
- **80-character description** for visual categories (150 for DJ/MC/celebrant/planner), prepared from the vendor's own answers for one-tap confirmation, **and a description editor on the finish page** (it was missing: vendors couldn't meet the rule there).
- **Event types** are pre-selected on prepared listings from verified information (the business's own site, or what the owner told us) and stay editable.
- **Finish page** says exactly what's left ("Still to do: …") instead of "Add 3 photos and a package".
- **"Please add the photos I sent you"** now starts unticked (it was pre-ticked since #97, filing photo requests for everyone and making an IP declaration nobody chose).

## 2. Security

- **Independent review of channel-code verification** (stolen links, code replay, brute force, wrong-account claims, admin overrides): no blocker; 5 should-fixes, all fixed:
  - the code message names the claiming account (masked) and invites "not me";
  - admin decisions are single database calls with their audit entry in the same transaction; the database requires who and why, refuses an admin verify of a code claim before lockout, and refuses rewritten try counts or restored revoked links;
  - codes work only once marked sent, for 72 hours; admins can issue a new code; re-marking doesn't extend an expired code;
  - the code is never returned to the claimant's request path;
  - stale wording fixed.
- **Re-review of the hardening and the #110 merge**: no blocker; fixed: a new link for a self draft drops the account it was linked to; expired codes can't be revived; the gate runs inside `npm run build` and also requires #110's migration. My own new test then found and I fixed a NULL-logic gap in the new self-draft rule.
- **Verified in tests:** 12 parallel wrong codes on real Postgres: exactly 5 counted, then locked, even the right code; replay refused; another account refused; anon/vendor/non-MFA admin denied on every private table and service-only function (50/50); private price range never public without opt-in (UI, public API and table).
- **Open, accepted or process-controlled:**
  - *Admin claim links for a vendor's own draft* (#110, live since today) have no identity to check: whoever opens the link and saves gets the draft. **Process:** only issue one to the email or thread that originally contacted us about that draft. Approval review is the backstop.
  - A non-owner can burn 5 tries to reach an admin decision; admins only verify after confirming in the business's own thread (copy says a code sent *to* us is never proof).
  - The masked claimant email (first letter + domain) goes to the business; on a custom domain that can identify the claimant. Deliberate.

## 3. Results (all synthetic data; production read-only)

| Check | Result |
|---|---|
| Unit + SQL (all workstreams, integration branch, with #110) | **1,210 passed** |
| Real Postgres 17 races (separate connections), incl. parallel brute force | **7/7** |
| Typecheck, lint | clean |
| Schema parity: local rebuild vs production (12 object kinds incl. grants, sequences, policies, storage) | **identical** |
| Day 0 rehearsal (7 migrations in order) | each < 1 s; `release_readiness()` all true |
| Deploy gate | production `BLOCKED` (correct today); rehearsed DB `OK` |
| **Release journey, ALL flags on**, real Postgres/Auth/Storage, real WebKit + Chrome, 4 profiles (iPhone Safari, Android Chrome, Instagram iOS, Facebook Android) | **74/74**: claim → email code → save (ABN later) → code refused before sent → code verified → ABN → **real photo uploads** → description → quote details (private range kept private) → submit → approve → public page; storage permissions (anon/other vendor can't delete or upload), **deletion removes the file**, interrupted in-app sign-in reopened in Safari, expired link, session kept across visits |
| Claim journey, original flow (B flags off), real WebKit | **52/52** (4 profiles + failure paths: race, 5-try lock, replaced link, published email, business email, self-serve approval) |
| Quote profile + pricing + per-category journey | **24/24** |
| Discovery → publication (no manual DB inserts for the listing; previews from a fake business site) | **31/31**: discover → research → preview → permission → link → claim → code → 3 photos uploaded through the finish page → package → submit → approved by an MFA admin through RLS and the gates |
| B regression with all flags (mock stack) | **63/63** |
| B in-app sign-in (Instagram/Facebook, redirects, closed tabs, expired sessions) | **22/22** |
| Release access probe (anon / vendor / non-MFA admin) | **50/50** |
| General access probe (fresh database) | **39/39** |
| **Today's production app (622a82f) on the migrated database** | 30/32 (the 2 are a test-fixture count: the probe's own draft); sign-up, drafts, claims, purge, rate limits all pass |
| Same app on the **rolled-back** database | 30/32 (same fixture count) |
| Rollback of all 7, newest first | clean; claim protection kept by design |
| Time (release journey, machine time) | claim link → saved 2.7–7.4 s; → submitted 14–25 s per device |

Mobile screenshots (real engines): `screenshots-redesign/release-r9/release/` (`iphone-safari-*` and `instagram-ios-*` are WebKit 27.2; `android-chrome-*` and `facebook-android-*` are Chrome 157), plus `public-listing.png`, `expired-link.png`, `handoff-*`. Original-flow and quote/discovery shots: `release-r9/claim`, `release-r9/quote`, `release-r9/discovery`.

## 4. Remaining bugs and known issues (none block the release)

- **Photos are served full size** on public listings (2400×1600 originals straight from Storage). Same in production today. Worth a small follow-up (resized delivery).
- **A staff account that prepared drafts can't be deleted** (a production constraint keeps who prepared it). Pre-existing; keeps the audit trail.
- **2 live listings are short of the new description minimum** (MB Photomedia 50/80, Dj Andrew James 114/150). They stay live; grace list.
- **Brave Search: don't activate.** Its terms forbid storing search results beyond transient use, and discovery currently stores the result URL and title fallback. Details and the fix: `brave-abn-prep.md`. ABN Lookup is ready once you register (free; GUID by email).
- **Test-only notes:** journeys flake when the machine's load spikes (load average 43 at one point today); reruns pass.

## 5. Release commands, migration and flag sequence, rollback

All in `docs/vendor-acquisition/RELEASE-HANDOVER.md` (one sequence; push and PR commands; Day 0 `psql` commands; gate check; merge order; flag order; Vercel Instant Rollback target `dpl_P5vBsdyZj8mhMCEuHzWgUXcKoZsP`; database rollback newest first).

## 6. Hosted staging and real-device checklist

Staging project `ksrsjavkfulhznjhexqj` is isolated (production's site uses `pzeosxtdulveuywhmkfe`) and empty (0 rows in every table; nothing to lose; the script backs up anyway).

1. You: put the staging **session-pooler** URL (Dashboard → Connect) and the **service-role key** in `~/.evntly-staging.env` (`TARGET_DB_URL=…`, `STAGING_SERVICE_ROLE_KEY=…`).
2. Me (on your go-ahead): `TARGET_REF=ksrsjavkfulhznjhexqj tests/e2e/real-supabase/rebuild-staging.sh`: backup, production schema + #110, grants, storage buckets/policies, parity check, the 7 migrations, readiness.
3. You (Supabase dashboard, staging): Auth → URL configuration (site URL = the staging app URL; redirect URL `<staging>/auth/confirm`); email templates (Confirm signup + Magic link from the README); OTP length 6.
4. App on staging, your choice: (a) you push `integration/vendor-acquisition` to a non-PR branch and set **branch-scoped Preview env vars** for that branch pointing at staging (URL, keys, all flags on), or (b) approve a `vercel deploy` (preview) from my machine with the same env passed on the command line. Preview deployments sit behind Vercel login (SSO); you can open them on your phone signed in.
5. Me: rerun the release journey and probes against staging.
6. You, on real devices (15 min): open a prepared claim link from an Instagram DM and from a Facebook Messenger message (in-app browser), sign in by email code, save, type the code, add 3 photos from the camera roll, submit; repeat on Safari and Android Chrome; tap "Open in browser" halfway through once.

## 7. Pilot queue (prepared, nothing sent)

`outreach/pilot-1/QUEUE-v2-1-dec.md` (local, git-excluded):
- **Eligible now** (live features, no release needed): **Vivid Images** and **Blossom Hair & Makeup** (registered, no listing; #110 lets you send them a link to their own saved draft); **Rosalia Studio** and **Sweet Sienna** (asked "what do I need to do?" on 30 Nov; reply in thread).
- **Release day:** **Dream Reflection** (explicit yes → prepared draft + claim link); **Barefaced Bridal** (read the thread first).
- **Needs permission first:** the other 14 (permission question only; no links in public comments).
- Individual messages drafted for the first six; funnel measured by `daily-report.sql` (eligible → sent → opened → registered → saved → verified → submitted → live; needs `CLAIM_FUNNEL_EVENTS=on`); your minutes recorded per vendor.

## 8. Safeguards for your review

Pre-push hook (blocks any linked worktree and any agent shell) and Claude Code deny rules (push, PR create/merge, production deploys/migrations, Vercel env/promote/rollback): `side-session-notes/…/release/pre-push.proposed`, `…/release/claude-deny-rules.json`. Branch protection on `main` is the real lock.
