# Vendor acquisition release (#111): GO / NO-GO, 2 Dec 2026, afternoon

## Decision: **NO-GO until the 4 manual items below are done. Everything automatable is done and passing.**

Nothing here bypasses a gate:
- the deploy gate (`release_readiness()`) still blocks the build until the 9 migrations are applied;
- every new behaviour is behind a flag that is off at merge.

### Your checklist, in order (one sitting, about 45 minutes)

| # | Item | Why it blocks | Time |
|---|---|---|---|
| 1 | **Push the branch** (agents never push): `git push origin feat/claim-first-onboarding` | PR #111 needs commits `b9264c8` (Semgrep fix) → `07cba6d` + the e2e commit; CI must go green on them | 1 min |
| 2 | **Two real-phone checks** on staging: open a prepared link from an Instagram DM and from Messenger (in-app browser), claim with the emailed code, add 1 photo from the camera roll, submit. The watcher is still running and shows "waiting". | Real in-app browsers and real mail apps can't be emulated. This is also the proof that in-app browsers work without the "open in Safari" instruction. | 15 min |
| 3 | **Staging auth script** `tests/e2e/real-supabase/set-staging-auth.sh` with your Supabase token, or accept the risk | Staging's Site URL still points at an old preview, so staging email buttons open the wrong host (staging only; production is set) | 2 min |
| 4 | **Production, in `RELEASE-HANDOVER.md` §8–9 order:** backup → 9 migrations → `release_readiness()` all true → merge #111 (flags off) → smoke `production-smoke.mjs … off` (15/15) → flags → `CLAIM_FIRST=pilot` | Your approval at each step | 25 min |

### Verified today (automated, synthetic data, staging + local)

| Requirement | Result | Evidence |
|---|---|---|
| Custom-quote submission without a priced package | **Pass**: one confirm completes the quote profile; prepared quote details carried over exactly; no price created | `friction-hosted.mjs` A (13/13 overall); hosted suite submits with a quote profile |
| Passwordless sign-in (emailed code) | Pass on the local stack with real mail (`claim-first-journey.mjs`). On hosted staging the code step uses an admin link, because staging can't mail synthetic inboxes. | redesign §15–16 |
| Draft saving and resume | Pass: autosave; "closed before claiming, back later" and "another device" journeys | hosted suite |
| Ownership verification | Pass: emailed code to the owner-given address = `email_match`; a forwarded link can't revoke, decline or change the email | hosted suite, `friction-hosted.mjs` C |
| Mobile onboarding (iPhone Safari, Instagram iOS, Android Chrome, Facebook Android profiles) | Pass: claim in about 8 s and finish-to-submit in about 9 s automated. **Real devices pending (item 2).** | hosted suite |
| Wrong email | Pass: claim-page request (logged once a day, staff emailed, nothing changed). The admin correction re-runs the database checks. | `friction-hosted.mjs` C + unit tests |
| Unit / typecheck / lint | 1,247 unit pass, tsc clean, eslint clean on changed files | local |

### Not automatable, so stated plainly

- **Inbound response time:** Instagram and Facebook messages aren't stored. The daily report gives our reply lag only where a reply was logged.
- **Exact submission time:** the database has no `submitted_at`. Time-to-submit is approximate (an upper bound) until one is added. It needs a small migration; it's not in this release.
- **Admin "Correct owner email":** unit-tested only. It needs an admin + MFA session, so check it once in Admin after the merge.
- **Admin CSV import:** the Import button asks for confirmation in a browser dialog. That keeps a human in the loop (by design), so the import stays a one-click task for you.

## Update, 2 Dec ~16:00: every check that doesn't need Sai

| Check | Result |
|---|---|
| CI on PR #111 (`0d29e1d`, after merging main #112–#117) | **All green**: test-and-build, sast, secret-scan, dependency-audit, Vercel |
| Hosted claim-first suite on the merged build | **66/66** (one earlier 64/65 run: a timing flake on iPhone Safari's description save; passed on re-run) |
| Friction fixes on the merged build | **13/13** |
| Production schema fingerprint vs the migration rehearsal | **All 12 kinds identical**, so the rehearsal still holds |
| Production migrations | None of the release's 8 applied (last: `vendor_draft_pending_owner`): expected before Day 0 |
| Production smoke (read-only), `off` | **14/15**: only `/become-a-vendor/sign-in` (404), which ships with #111 |
| Real iOS Safari (simulator) with a real emailed code | **Pass (16:33–16:37):** real 6-digit code delivered to a real inbox and auto-submitted on the 6th digit → "Your business profile is saved!" → ABN → 1 photo from the real iOS photo picker → prepared quote details (one confirm, reply time 24 h) → Submit with **no package** → `pending_review`, `email_match` ownership verified, marketing consent `withdrawn` (box left unticked). Notes: the simulator drops characters when keys are sent in a burst (typed one at a time, all 11 ABN digits went in; not a page bug); each consent document has 2 rows (sign-up + claim, append-only), as designed. |
| Staging auth script | Needs Sai's personal Supabase token. Staging-only email-button fix, **not a production gate**. |
| Instagram / Messenger in-app browsers on a real phone | Needs Sai's phone. Emulated profiles pass 66/66. |

**One thing to check before the pilot** (Supabase → Authentication → Rate limits on production): "Emails sent per hour" must comfortably exceed the expected claims per hour (≥ 30 with custom SMTP). Staging's low limit is what blocked today's simulator run.

## Decision, 3 Dec 2026: real-phone checks skipped, risk accepted by Sai

Sai chose to **accept the risk** instead of running the two real-phone checks (Instagram DM and Messenger in-app browsers). Staging on 3 Dec: the three prepared phone-check links were never opened.

What still covers this path:
- Hosted staging suite with Instagram iOS and Facebook Android in-app browser profiles: pass.
- Real iPhone Safari (simulator) with a real emailed code, claim → submit: pass (2 Dec 16:33).

Remaining risk: a real Instagram/Messenger in-app browser or the switch to the mail app breaks for a vendor. Contained by `CLAIM_FIRST=pilot` (only drafts ticked as pilot), the 8.4 dry run on a real iPhone before inviting vendors, and rollback by unsetting `CLAIM_FIRST` (minutes).

Still required before the merge: #111 CI green, backup (§8.1), 9 migrations with `release_readiness()` 9/9, each step with Sai's approval. The staging auth script (item 3) affects staging only and doesn't block production.

## Decision, 3 Dec 2026 (~00:50): Supabase's daily backup instead of our own pg_dump

Sai chose to rely on Supabase's scheduled backup rather than a local `pg_dump` (§8.1). Checked in the dashboard: latest scheduled (physical) backup **01 Dec 2026 18:59 UTC (2 Dec 5:59 AM Sydney)**, daily since 25 Nov; **point-in-time recovery is OFF** (add-on not enabled). Restoring would lose everything written after that backup (e.g. drafts and listings saved on 2 Dec). The release migrations are additive and each has a tested rollback file, so a full restore should never be needed.
