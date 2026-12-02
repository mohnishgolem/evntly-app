## Vendor acquisition release + claim-first onboarding (one release PR)

This one PR carries the whole release to `main`:
- the vendor-acquisition branches that were stacked (#109, B1–B4, quote profile, discovery);
- claim-first onboarding.

It supersedes #109 and the other stacked PRs, which can be closed once this merges.

**Every new behaviour is behind a flag that is OFF at merge**, apart from the release-wide fixes and rules listed under "Live as soon as it merges". **Merging deploys production**, so it must follow the order below.

### What's in it
| Area | What |
|---|---|
| Claims + ownership (#109) | Claim links for owners without an email; ownership verification (owner-given email or a channel code); business-email verification; database guards; **deploy gate** (`release_readiness()`) |
| Funnel (B1) | Claim funnel events, first-party visitor id |
| Sign-in (B2) | Email-code sign-in for the listing journey; drafts survive every method |
| Entry (B3, B4) | One vendor entry point; three-screen claim; ABN after saving |
| Quote profile | Quote-priced listings without a package; price visibility; category description minimums |
| Discovery (C) | Research previews, recovery queue, workspace |
| **Claim-first** | One consent tick (existing wording); emailed code = account + ownership; 1 photo to submit (3+ recommended); 14-day invitations with secure reissue; focused journey (no app navigation); pilot mode; separate KPIs and pilot scorecard |
| **Friction fixes (2 Dec)** | Custom-quote drafts carry the quote details we prepared (no price ever), so quote vendors submit without a package; claim page "I use a different email" (staff-confirmed request, never a change from the link); admin "Correct owner email" (admin + MFA, re-runs the database checks); daily conversion report SQL |

### Flags (all off at merge; switch on in `RELEASE-HANDOVER.md` order)
`CLAIM_FUNNEL_EVENTS`, `NEXT_PUBLIC_VISITOR_COOKIE`, `LISTING_QUOTE_PROFILE`, `PASSWORDLESS_VENDOR_SIGNIN`, `SINGLE_VENDOR_ENTRY`, `CLAIM_THREE_SCREENS`, `CLAIM_SAVE_BEFORE_ABN`, `CLAIM_BUSINESS_EMAIL_VERIFY`, then `CLAIM_FIRST=pilot` (separate approval), and `ABR_GUID` (optional).

### Live as soon as it merges (whatever the flags)
- **One photo is enough to submit**, every category (migration 8); the app recommends 3+.
- A claim can never make two listings; cancelled claims are ignored.
- Release-wide fixes:
  - photo compression with GPS removed;
  - upload error messages;
  - the quote-save and $ fixes;
  - no second agreement tick on the fallback save;
  - description autosave;
  - one done-for-you offer;
  - new invitations last 14 days.

### Database: 9 migrations, applied BEFORE merging (deploy gate blocks the build otherwise)
| # | Migration |
|---|---|
| 1 | `20261201100000_claim_ownership_verification` |
| 2 | `20261202100000_claim_funnel_events` |
| 3 | `20261203090000_listing_submit_requirements` |
| 4 | `20261204090000_vendor_discovery` |
| 5 | `20261205090000_business_email_verification` |
| 6 | `20261206090000_quote_profile` |
| 7 | `20261207090000_category_photo_minimum` |
| 8 | `20261208090000_claim_first` |

(#110's `20261202090000_vendor_draft_pending_owner` is already live.) Each has a rollback in `supabase/rollbacks/`. Rehearsed on staging: roll back → apply → roll back → re-apply, with no data change.

### Release order (each step needs Sai's approval)
1. **Before:**
   - the 2 real-phone checks (Instagram → Safari, Messenger);
   - the staging auth script;
   - this PR's CI green.
2. **Backup**, then the **9 migrations**; `release_readiness()` all true (`RELEASE-HANDOVER.md` §2 and §8).
3. **Merge** this PR with every flag off. Then smoke test:
   - `node tests/e2e/real-supabase/production-smoke.mjs https://evntlyapp.com off` (expect 15/15);
   - by hand: an existing vendor's dashboard; Admin → Vendor drafts.
4. **Flags** in the `RELEASE-HANDOVER.md` §4 order.
5. **Pilot:** `CLAIM_FIRST=pilot`, a team-inbox dry run, then 5–10 vendors (`outreach/claim-first-pilot/`).

**Rollback:**
1. Flags off.
2. Vercel Instant Rollback.
3. Database rollbacks, newest first, only if a migration itself is at fault.

### Tests (2 Dec, hosted staging + local)
| Suite | Result |
|---|---|
| Claim-first, pilot mode, 4 phone profiles (incl. forwarded-link decline, no nav on sign-in page), build `evntly-go1yxi5qz` (2 Dec, with friction fixes) | 66/66 (flag-off-later scenarios not in this run; 68/68 on the previous build) |
| Friction fixes on hosted staging (prepared quote details, different-email request) | 13/13 |
| Current flow, flag off | 74/74 |
| iPhone Safari (iOS Simulator), real photo picker, full claim → submit | pass |
| Simultaneous saves (DB) | 1 listing from 8 (local) / 15 (staging) |
| Rollback impact (transaction) | 7/7 |
| Reporting fixtures (KPIs, pilot scorecard) | 30/30 |
| Unit | 1,247 |
| Production smoke (read-only, today's production) | 14/15 (the vendor sign-in page ships with this release) |

Security this round:
- a forwarded claim link can no longer revoke an invitation or opt a business out;
- the GCM tag length on the draft hand-off link is pinned (Semgrep).

Docs:
- `docs/vendor-acquisition/RELEASE-HANDOVER.md` (sequence)
- `claim-first-redesign.md` §11–16 (evidence, flag isolation)
- GO/NO-GO reports

### Before merging
- [ ] Sai's two phone checks
- [ ] Staging auth script run (email button → staging alias)
- [ ] CI green (sast fixed in b9264c8)
- [ ] Production backup taken; 9 migrations applied; `release_readiness()` all true
- [ ] Merge with all flags off → smoke 15/15

🤖 Generated with [Claude Code](https://claude.com/claude-code)
