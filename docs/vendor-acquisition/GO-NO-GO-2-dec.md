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
