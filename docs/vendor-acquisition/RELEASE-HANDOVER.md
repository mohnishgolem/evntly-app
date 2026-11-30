# Vendor acquisition release: handover for Sai (1 Dec 2026)

**Nothing has been pushed, merged, deployed, applied to production, sent or bought.** All combined tests pass on `integration/vendor-acquisition`; the branches are ready for your review. Every command below is for you to review and run from the main checkout (`/Users/saigolem/evntly-app`). Agents never push (see the hook fix in section 9).

## 1. Branches and dependencies

```
main
 └─ feat/claim-without-email   (#109, draft PR exists)       A: claims, ownership, business-email verification
     ├─ feat/funnel-visitor-attribution                      B1: funnel events, visitor id
     │   └─ feat/passwordless-email-signin                   B2: passwordless sign-in, tour fix
     │       └─ feat/single-vendor-entry                     B3: one entry point
     │           └─ feat/claim-three-screens                 B4: 3-screen claim, ABN later, paperwork gate
     ├─ feat/quote-profile                                   quote profile, price display, suggestions
     └─ feat/vendor-discovery-engine                         C: discovery, previews, recovery queue, workspace
integration/vendor-acquisition (local only, not for a PR): all of the above merged; every combined test runs here
```

Before pushing, each stack must contain #109's final tip (`git merge-base --is-ancestor feat/claim-without-email <branch>`). B and C rebase onto it as their last step; their HANDOVER files list the exact tips.

## 2. Push commands (main checkout)

```bash
cd /Users/saigolem/evntly-app
```

```bash
git push origin feat/claim-without-email
```

```bash
git push -u origin feat/funnel-visitor-attribution feat/passwordless-email-signin feat/single-vendor-entry feat/claim-three-screens feat/quote-profile feat/vendor-discovery-engine
```

Then the draft PRs. The B1–B4 commands and bodies are in `side-session-notes/…/workstream-b/HANDOVER.md`; C's is in `side-session-notes/…/HANDOVER.md`. The quote profile:

```bash
gh pr create --draft --base feat/claim-without-email --head feat/quote-profile --title "Quote profile, vendor-controlled pricing and suggested quote details" --body-file "/Users/saigolem/Library/Application Support/Claude/side-session-notes/local_064ab652-4f2e-4d4f-bc27-cd08274fa41a/release/PR_BODY-quote-profile.md"
```

## 3. Recommended merge order

1. **#109**, then retarget each PR that was based on it to `main`.
2. **B1 → B2 → B3 → B4** (stacked; retarget each to `main` after the previous merges).
3. **Quote profile.** Rebase onto `main` after B4. Two files conflict (`listing-completion.ts`, `vendor-dashboard/finish/page.tsx`); keep both sides, exactly as resolved in `integration/vendor-acquisition`.
4. **C discovery.** Merges cleanly.

## 4. Migrations: order, checks and rollback

Apply in version order, **each migration before the app version that needs it**:

| # | Migration | From | App depends on it? | Check after applying (read-only) |
|---|---|---|---|---|
| 1 | `20261201100000_claim_ownership_verification` | #109 | **Yes**: #109's app calls its functions | `select to_regproc('public.reserve_listing_draft')` |
| 2 | `20261202090000_claim_funnel_events` | B1 | only with `CLAIM_FUNNEL_EVENTS=on` | see the B flags doc |
| 3 | `20261203090000_listing_submit_requirements` | B4 | only with `CLAIM_SAVE_BEFORE_ABN=on` | see the B flags doc |
| 4 | `20261204090000_vendor_discovery` | C | the admin workspace only | `select to_regclass('public.vendor_research_previews')` |
| 5 | `20261205090000_business_email_verification` | #109 | only with `CLAIM_BUSINESS_EMAIL_VERIFY=on` | `select to_regproc('public.business_email_trust')` |
| 6 | `20261206090000_quote_profile` | quote | **Yes**: public listing queries select its 4 price columns | `select to_regproc('public.quote_profile_complete')` |
| 7 | `20261207090000_category_photo_minimum` | quote | no flag: **the rule is live once applied** (DJ/MC/celebrant/planner: 1 photo + 150-character description; others 3 photos) | `select public.min_photos_for('dj')` returns 1 |

- **Version clash fixed:** #109's migration was `20261201090000`, the same version as the `founding_facebook_email_sources` migration already on main. It's renamed to `20261201100000`.
- **Pre-check against production (done, read-only, 30 Nov):** no existing rows conflict with the new unique indexes. 0 of 17 approved listings are affected by the ownership gate. Nothing is published by the price-display migration.
- **Rollback:** each migration has `supabase/rollbacks/<version>.down.sql`. Apply newest first. **Tested on a full copy of the local database: all seven rolled back, and listings, drafts, audit events, photos, packages, prospects, users and every ownership decision were byte-identical afterwards. Rolling forward again also worked.**
  - The claim rollback keeps the ownership gate, the guard and the audit history, by design.
  - Turn off a feature's flag **before** rolling back its migration.

## 5. Feature flags: all OFF by default; activation order

Each flag turns on only after its migration is applied **and** its check passes:

1. `LISTING_QUOTE_PROFILE` (needs #6).
2. `CLAIM_FUNNEL_EVENTS`, then `NEXT_PUBLIC_VISITOR_COOKIE` (needs #2; the cookie needs the Privacy Policy sentence that's in B1; it's a build-time flag, so redeploy).
3. `PASSWORDLESS_VENDOR_SIGNIN` (Supabase magic-link template pasted, OTP length 6).
4. `SINGLE_VENDOR_ENTRY`.
5. `CLAIM_THREE_SCREENS`.
6. `CLAIM_SAVE_BEFORE_ABN` (needs #3).
7. `CLAIM_BUSINESS_EMAIL_VERIFY` (needs #5). Optional; can go on any time after #5.

Full detail with SQL checks: `docs/vendor-acquisition/workstream-b-flags.md`.

## 6. Combined test and security results (integration branch)

| Suite | Result |
|---|---|
| Unit + PGlite SQL (all workstreams together) | **1,180 passed**, 6 skipped (the Docker suite below) |
| Real Postgres 17 races, separate connections (`EVNTLY_PG_DOCKER=1`) | **6/6** |
| Typecheck, lint | clean |
| **Local stack with PRODUCTION's grants replayed** (`tests/e2e/real-supabase/apply-prod-grants.sh`) | anon can't read listing rows wholesale or `phone`/`owner_email`; can read the public price fields; can't read the private range table or drafts |
| Release security probe (`release-access-probe.mjs`, synthetic users) | **50/50**: anon, vendor and non-MFA admin denied on all 7 private tables and 8 service-only functions; vendor B refused on vendor A's quote profile, private range, listing and submit; vendors can't approve themselves |
| Claim journey, real stack, 4 device profiles + failure paths (B's flags off) | **48/48** |
| Quote profile + pricing + per-category minimum journey, real stack | **24/24** (a DJ with 1 photo + description + package submits; a florist with 1 photo can't) |
| One completeness rule | Submit, B4's blockers, approval, the checklist, reminders and the admin views all follow `listing_completion()`, checked in the live function definitions |
| Rollback of all seven migrations on a database copy | data identical; roll-forward OK |
| B's suites with ALL flags on (mock stack, production build of the integration branch) | **regression 63/63, in-app sign-in 22/22** (Instagram/Facebook auth, claim kept across redirects, devices, closed tabs, expired sessions) |
| Discovery end to end (discover → research → preview → permission → link → claim → verify → complete → approve), real stack, synthetic business | **31/31** (about 13 s machine time). Stand-in: the local stack has no `portfolio` storage bucket, so 3 photo rows were inserted directly; the existing upload screen wasn't exercised in this run |

Security findings fixed this release:
- 2 blockers and 13 issues from the independent review (email swap → auto-verify; claim release race);
- 4 issues from the re-review;
- races found by real-Postgres tests (link to a released claim; FK cascade blocked);
- a null-completeness hole (a null `complete` would have passed the approval gate);
- submit ignoring the quote profile;
- a form that wiped input after an error;
- a dropped-connection blank page;
- a migration version clash.

## 7. Screenshots (git-excluded)

- `screenshots-redesign/integration/claim/`: 4 device profiles, failure paths.
- `screenshots-redesign/integration/quote/`: quote profile, price display.
- `screenshots-redesign/integration/discovery/`: end-to-end journey.
- `screenshots-redesign/onboarding-b/`: B's three-screen claim on 4 profiles.

## 8. Discovery dry run, APIs and costs

- **Dry run 2:** 20 businesses in 65 s, **$0.00**. Hand-checked accuracy on 11 website-backed previews: name 100%, category 100%, city 91% (the miss is flagged for confirmation), event tags 100%, duplicates 2/2. Picked exactly Dream Reflection and Barefaced Bridal for claim links. Manual work: 2–5 min per business that already said yes, 5–7 min over two touches for new ones.
- **Free sources:**
  - business websites (robots.txt respected);
  - OpenStreetMap Overpass (the public instance timed out on the day; the adapter is built);
  - ABN Lookup (free, needs a GUID registration).
- **Paid, optional:**
  - **Brave Search API** (about 1,000 searches a month free, then US$5 per 1,000) unlocks automatic discovery by category × suburb.
  - Google Places: 5,000 free calls a month, then US$32 per 1,000. Not built, because of Maps data terms.
  - Google Custom Search: closed to new customers.
- **AI writer, optional:** about $0.003 per preview (Opus 5.5), $0.0015 (Sonnet 5.5) or $0.00007 (Haiku 5.5).
- **Cost per prepared listing today: $0.00 plus about 2–7 minutes of your time.**

## 9. Repository safeguard: pre-push hook fix (review, then run yourself)

The proposed hook blocks pushes from **any** linked worktree (the 1 Dec push came from `../evntly-claim`, outside `.claude/worktrees/`) and from **any** AI agent shell, even in the main checkout. You can still push from your own terminal by typing the branch name. Tested without installing:
- blocked: agent in an external worktree;
- blocked: agent in the main checkout;
- blocked: any worktree;
- allowed: a normal push from the main checkout.

```bash
diff /Users/saigolem/evntly-app/.git/hooks/pre-push "/Users/saigolem/Library/Application Support/Claude/side-session-notes/local_064ab652-4f2e-4d4f-bc27-cd08274fa41a/release/pre-push.proposed"
```

```bash
cp "/Users/saigolem/Library/Application Support/Claude/side-session-notes/local_064ab652-4f2e-4d4f-bc27-cd08274fa41a/release/pre-push.proposed" /Users/saigolem/evntly-app/.git/hooks/pre-push && chmod +x /Users/saigolem/evntly-app/.git/hooks/pre-push
```

A hook is a guard rail (`--no-verify` skips it). For a lock, add Claude Code deny rules (`Bash(git push:*)`, `Bash(gh pr create:*)`, `Bash(gh pr merge:*)`) in your user settings, and branch protection on `main` in GitHub.

## 10. Controlled launch: up to 20 eligible vendors (target 10 genuine live)

C's full plan is `outreach/pilot-1/PLAN.md`, with `selection.csv`, `daily-report.sql` and `results-template.md`. Summary:
- **Day 0:** apply migrations 1, 4, 6 (and optionally 2, 5); deploy; turn on `LISTING_QUOTE_PROFILE`; import the recovery queue (check-only first: expect 47 rows); tick the 20 "In pilot 1".
- **2–14 Dec**, about 15–25 min a day:
  - Dream Reflection and Barefaced Bridal first (explicit yes, so claim links);
  - the 3 accounts that already started;
  - then permission questions in existing threads.
  - One message each, no links in public comments, "no" means do-not-contact the same day.
- **Corrections to the plan from this round:**
  - Approval needs the category's photo minimum (3, or **1 + a 150-character description** for DJs, MCs, celebrants and planners) + **a package or quote details**.
  - For code claims you only paste the prepared message into the business's own thread; **the vendor types the code**, so there's no admin confirm step. Locked claims (5 wrong codes) have an admin override.
- **Measured for real (not browser time):**
  - per-vendor elapsed and active time from draft/claim/verify/photo/submit timestamps and B1's funnel events;
  - claim conversion, completion rate, and where people stopped plus one "what stopped you?" (people already in a conversation only);
  - your minutes per vendor.
- **Realistic expectation:** 20 prospects → about 10–12 open the link → 8–10 save → about 6–8 complete and go live in the first 2–3 weeks. Reaching 10 genuine live vendors likely needs pilot 2 (the next 10–15 from the queue).

## 11. Remaining blockers and decisions

- **Decided 1 Dec:** per-category photo minimum **approved and built** (migration 7).
- **Your decisions:**
  1. Require a confirmed 80+ character description for **visual** categories too? Service-led vendors now need 150+ characters.
  2. Pre-select usual event types per category?
  3. Brave Search key (paid, optional) and ABN Lookup GUID (free).
- **Hosted staging** (`evntly-staging`) has only 4 migrations from September. Testing used the local stack with production's schema and **production's grants replayed**. Rebuilding hosted staging needs your go-ahead.
- **Real iOS WebKit** wasn't run (the cached build doesn't match; no download without asking). The iOS profiles ran on Chrome with iOS user agents. B's in-app tests cover Instagram/Facebook behaviour.
- **Known by-design gaps** (B): "Open in browser" mid-sign-in, and a second device before saving a no-email draft. Suggested fix (not built): an "open in Safari first" hint in in-app browsers.
- **30-day grace period** for the 4 incomplete listings: `outreach/13-grace-period-plans.md`. Manual review on day 30; nothing is automatic.
