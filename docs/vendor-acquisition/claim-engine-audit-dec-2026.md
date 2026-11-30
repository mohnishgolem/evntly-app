# Vendor acquisition and claim engine: audit and plan (1 Dec 2026)

Success metric: **genuine, approved, live vendor listings.** Not scraped businesses, traffic or registered accounts.

All numbers are from production, read-only, on 30 Nov 2026, with test/internal accounts excluded by `internal_test_user_ids()`. No production data was changed.

## 1. Baseline

| | Count |
|---|---|
| Genuine vendor accounts | 23 (22 email/password, 1 Google) |
| …with no listing at all | 5 (+1 created today) |
| Listings | 18: 17 approved, 1 draft |
| Approved **and** complete (≥3 photos, ≥1 package) | 13 |
| Approved but incomplete (approved before the 18 Nov gate) | 4 |
| Prospects: discovered / verified / contacted / **interested** | 134 / 23 / 103 / **41** |
| Interested prospects who registered | **1** |
| Interested prospects with an email on file | 5 |
| Prepared ("assisted") drafts ever made | 1 (unclaimed) |
| Self-serve drafts | 5 (2 saved as listings) |

Live categories: photographer 8, DJ 4, videographer 3, MC 1, caterer 1. **Florist, decorator/stylist, makeup, event planner, venue and others have 0.**

### Where vendors drop off

1. **Interested → registered: 1 of 41 (2%).** This is the bottleneck. Everything after it converts reasonably (23 accounts → 18 listings → 17 approved).
2. **Why:** 36 of the 41 said yes in an Instagram or Facebook thread, and we have no email for them. The prepared-draft feature (PR #97, live) requires the owner's email *before* the draft is made, because a verified matching email is its only proof of ownership. So the people who already said yes couldn't be sent a claim link. They were sent a generic sign-up link instead and had to build the listing themselves.
3. **Account → listing: 5 of 23 stuck** (1–15 days old). They have verified accounts but no listing.
4. **Approved → complete: 4 thin listings** are live with 0 photos or no package.
5. Funnel events `account_created` / `listing_created` / `email_confirmed` are recorded **without `visitor_id`**, so the per-visitor funnel shows 0 for them. Counts from the tables (above) are the reliable source until that's fixed (R6).

### What already exists and is reused (no rebuild needed)

| Spec item | Already in production |
|---|---|
| Preview before registering | `/become-a-vendor/start`: 8-step builder, draft in browser + server, preview step |
| Drafts saved across devices | `vendor_listing_drafts` + "email me a link to continue" + verified-email lookup |
| Pre-filled prepared listing + claim link | `/become-a-vendor/claim/[token]`, Admin → Vendor drafts |
| Secure tokens | 256-bit, SHA-256 stored only, 30-day expiry, revocable, `noindex`, `no-referrer` |
| Optional packages/portfolio at first | Builder: only category, name, suburb, events, pricing required; photos and packages are on the finish page |
| Ownership + terms gate | Verified email + valid ABN + Vendor Service Agreement (`createVendorListing`) |
| Nothing public until approved | Draft listing → submit → admin approval; completion gate (3 photos + 1 package) |
| Honest AI descriptions | `assist.ts`: Claude, vendor's own words only, never invents facts or prices; plain fallback |
| Prospect pipeline, consent, do-not-contact, 1 follow-up max | `vendor_prospects` + RPCs + `vendor_prospect_events` |
| Test-account exclusion | `internal_test_user_ids()`, `admin_verified_vendor_funnel` |
| Social sign-in | Google and Apple (`signInWithOAuth`) |

### Remaining friction

| Issue | Impact | Fix |
|---|---|---|
| Prepared drafts need an email | Blocks 36 of 41 warm leads | **This PR** |
| Prospect dedupe is email/name-only | 3 interested prospects already have accounts or listings | R3: match on person name + IG handle |
| Sign-up is email + password + 6-digit code | Extra step on mobile; magic link would remove the password | R2: passwordless email option (Supabase OTP), keep code verification |
| ABN required before the listing exists | Some sole traders don't have it handy | Keep it (marketplace and agreement requirement), but allow "save, add ABN later, before submit": R4 |
| `/vendor-signup` legacy 5-step form still linked | Two ways in, duplicate questions | R5: route all entry points through the builder |

## 2. What this PR builds (increment 1)

**Claim links for owners we only know by Instagram, Facebook or website.**

```
Before (owner said yes in an IG/FB thread, no email)
  Sai sends a sign-up link → owner creates account → builds listing from scratch
  (8 questions, ABN, agreement) → finish page → submit → approve      ≈ 1 in 41 did

After
  Sai prepares the draft from their public page (2 min, Admin → Vendor drafts, email blank)
  → sends claim link in the same thread
  → owner opens link: sees their prepared listing           (no account needed to look)
  → "Review and edit my listing" → confirm/correct            (pre-filled)
  → sign up (email + code, or Google/Apple)
  → ABN + agreement → saved as private draft listing          (≈60 s if ABN is to hand)
  → finish page shows code EV-XXXXXX: "reply with it in our chat"
  → Sai sees the code arrive from the business's account → Verify owner
  → photos + package → submit → approve → live
```

### Security model

- **A claim link never proves ownership.** It only lets someone see and start claiming the draft.
- **With an owner email on file** (unchanged): only that verified email can claim. Ownership is verified at claim time (`email_match`).
- **Without one** (new): any verified account can claim, but the claim records `channel_code` and a random 6-character code (unambiguous alphabet). **The database refuses to approve the listing** until an admin confirms the code arrived from the business's own account (`enforce_claim_ownership_on_approval` trigger). The trigger matches by `provider_id` **or** `claimed_by`, so an unlinked draft still blocks approval.
- **Single use / race-safe:** the claim is one conditional `UPDATE … WHERE claimed_at IS NULL AND revoked_at IS NULL AND expires_at > now()`. Two people opening the same link can't both claim it. If listing creation then fails, the claim is released.
- **Account takeover:** claiming never touches an existing listing. An account that already has a listing gets its claim released. A wrong person who claims ends up with a private draft that can't be approved, and the admin's "Not the owner" puts it in the audit log.
- **Duplicates:** the admin can't prepare a second open draft for the same business name, or a draft for a business that already has a listing.
- **Audit:** every prepare, link, open, claim, release, verify, reject and revoke is written to `vendor_listing_draft_events` (service role only; history survives purge).
- The code is stored in plaintext in a service-role-only table. That's deliberate: it's only meaningful when it arrives from the business's account, and an admin checks that by hand.

### Database migration plan

| Step | Where | Who |
|---|---|---|
| `20261201090000_claim_ownership_verification.sql` | PGlite tests (done) → staging → production | Sai approves each |
| Additive only: 7 nullable columns, 1 relaxed + 2 new checks, 1 trigger, 1 table | | |
| Existing data | 1 unclaimed assisted draft (has an email): unaffected. 2 claimed self drafts: unaffected (checks only apply to `assisted`) | |
| Rollback | `supabase/rollbacks/20261201090000_…down.sql`: deletes unclaimed email-less drafts, then restores the old constraint | Tested |

Deploy order: **migration first, then app**. The new app code writes the new columns, so it must not deploy before the migration. The old app keeps working on the migrated database: a trigger fills in `email_match` for claims it makes (it only ever lets the owner's own email claim), and the migration backfills any made before it runs.

## 3. Roadmap: remaining phases, in order of impact on live listings

| # | Item | Why this order | Size |
|---|---|---|---|
| R1 | **Work the recovery list** (local: `outreach/11-recovery-plan-1-dec.md`) | 41 warm leads + 5 stuck accounts + 4 thin listings. No code needed beyond this PR | Sai's time |
| R2 | Passwordless email sign-in on the claim path | Removes password creation from the 60-second path | S |
| R3 | Prospect dedupe on IG handle + person name; link drafts ↔ prospects in the pipeline view | Prevents duplicate outreach (3 found) | S |
| R4 | ABN "add before submit" instead of "before save" | Removes the most common stall for sole traders; still required before approval | S |
| R5 | One entry point: retire `/vendor-signup` for the builder | Removes duplicate forms | S |
| R6 | `visitor_id` on account/listing funnel events; claim-funnel stages (opened → claimed → verified → submitted → live) | Accurate drop-off by step | S |
| R7 | Acquisition statuses on prospects (Draft Ready → Invited → Viewed → Claimed → Verified …) derived from drafts + listings, not hand-set | Control centre; read-only view | M |
| R8 | ABN Lookup web service (free, needs a registered GUID) to verify ABN status + name match at save | Stronger verification | S |
| R9 | Discovery engine (search API + business website validation + confidence scoring) | **Deliberately last.** 133 discovered prospects are unworked, and conversion, not discovery, is the bottleneck. Building a crawler now adds cost and compliance risk without adding live listings | L |

Not planned: bulk collection from Google Maps, Instagram or Facebook, or automated sending. These are excluded by the spec and by the Spam Act approach already in use.

## 4. Operating costs

| Item | Cost driver | Notes |
|---|---|---|
| Prepared drafts | Admin time, ~2 min each | The real cost; 41 leads ≈ 1.5 hours |
| AI description (optional) | One short Claude call per draft, low effort | Cents per draft; check current API pricing before scaling |
| Ownership checks | ~30 s admin time each | |
| ABN Lookup (R8) | Free web service | Register for a GUID |
| Discovery (R9) | Search API per query + LLM classification | Only worth costing once conversion is fixed; cap per day in config |

**Cost per live vendor** = (ad spend + API spend + admin hours × rate) / newly live genuine listings. `acquisition_spend` already records spend by channel; R6/R7 adds the listing side.

## 5. Test and security report

| Check | Result |
|---|---|
| Full unit + SQL suite | 1,049 tests pass (129 files) |
| New SQL tests (PGlite, offline) | Email-optional permission; claim needs an ownership method; single use (second claim gets 0 rows); revoked and expired can't be claimed; approval blocked until verified (by provider and by claimant); rejected stays blocked; email match and self drafts don't block; audit log and drafts denied to anon/authenticated/admin; rollback |
| New unit tests | Cookie access rules; email match vs channel code; code alphabet; normalisation ("ev-k7 m2pq"); constant-time compare; finish-page card states |
| Typecheck, lint | Clean |
| Not covered here | True parallel connections (PGlite is single-connection; the single-use guarantee relies on Postgres row locking under READ COMMITTED, which re-checks the WHERE clause); browser E2E on a seeded staging DB; mobile visual check of the finish-page card |
| Independent review | `evntly-qa-security` agent: no blockers in what it could read; 4 should-fix items, all fixed (old-app compatibility, rejected claimant blocking a fresh draft, verify check-then-act, insert/owner-change path). Its guard refused `vendor-journey.ts`, `server.ts` and running tests, so claim/release was checked by the author only. **Needs a human review of `saveDraftAsListing`.** |
