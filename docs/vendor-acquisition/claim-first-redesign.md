# Claim-first vendor onboarding: audit and redesign (1 Dec 2026)

Branch `feat/claim-first-onboarding` (from `integration/vendor-acquisition`). Draft; nothing merged, deployed or sent.

## 1. What vendors go through today (measured)

Measured on hosted staging with real iOS Safari (Simulator), Sai's desktop Chrome run and Sai's Instagram run on an iPhone (1 Dec).

| # | Screen | What the vendor does | Abandonment risk seen |
|---|---|---|---|
| 1 | Claim page | Reads, scrolls past the preview, taps **Looks right: save it as mine** | "Not my business" is a `mailto:` link, which often does nothing in Instagram/Facebook browsers |
| 2 | Sign in | Types email, ticks **Terms**, (optional marketing), taps **Email me a code** | Typing an email on a phone; Terms tick is easy to miss |
| 3 | Mail app | Leaves Evntly, finds the email, comes back | The biggest drop-off point in in-app browsers (Instagram may reload on return) |
| 4 | Sign in (code) | Types or autofills the 6-digit code | Autofill works in Safari; less reliably in in-app browsers |
| 5 | Save | Banner says "saved to your account" but asks to save again; ticks **Vendor Service Agreement**; taps **Save my listing** | Second agreement; contradictory wording |
| 6 | Finish: ownership | Waits for a code staff paste into their Instagram/Facebook thread "within a few hours" | Sai never received one; vendors see an input and nothing to type |
| 7 | Finish: ABN | Types 11 digits, taps **Save ABN** | Error shows after the first digit; manual typing |
| 8 | Finish: description | Prefilled; taps **Save description** | Easy to miss the save button |
| 9 | Finish: photos | Picks 3 photos (2 for service-led: 1) | "3 required" wasn't stated (fixed today) |
| 10 | Finish: quote details | Prefilled; taps **Confirm quote details** | "$" typed → "Invalid input" (fixed today) |
| 11 | Finish: submit | Taps **Submit for review** | Status page then shows "Add a package" in red for quote vendors |

Happy path today: **4 screens + a trip to the mail app, about 22 taps, 4 typed fields (email, code, ownership code, ABN), and a wait of hours** for the ownership code. Three separate Save buttons on one page.

What already works well (keep): prepared listing and preview; secret, hashed, single-use claim links with expiry and `no-referrer`; passwordless email code with `one-time-code` autofill; Google hidden in in-app browsers; resume in another browser by reopening the link or signing in; ABN can come after saving; suggested description and quote details; append-only, versioned consent records (`record_legal_acceptance`); ownership can't be approved without verification (DB trigger); funnel events with test accounts excluded.

## 2. The redesign: review, claim, finish, submit

```
Open link → Review prepared profile → Claim (1 consent tick + emailed code) → "Your business profile is saved!" → Finish checklist → Submit
```

**Screen 1: Review and claim (one page).** The prepared profile, why we prepared it, Founding Vendor terms and pricing, privacy and contact. One button: **Claim my profile**. It opens, on the same page:
- When the owner gave us their email in our chat: "We'll send a 6-digit code to s•••@bloomflorals.com.au" (masked, never shown in full to whoever holds the link). Otherwise an email field.
- **One** consent checkbox: "I agree to the Terms, the Vendor Service Agreement and the Privacy Policy" (each linked, wording unchanged). Marketing stays a separate, optional box.
- **Send my code**.

**Screen 2: Code.** Autofill-ready field. When correct, in one step: the account is created or signed in, every document's current version is recorded with a timestamp, the listing is saved, and (when the email is the one the owner gave us) business ownership is verified.

**Screen 3: Success.** "Your business profile is saved! You're almost ready to go live on Evntly. Complete the remaining details below whenever you're ready." **Finish my profile** / **I'll finish later**. States are named plainly: *Saved (private)*, *Ownership verified*, *Submitted (in review)*, *Live*. Nothing says live until it is.

**Screen 4: Finish checklist** (only what's left, based on saved data):
- Business details: done (prepared)
- Account: done
- Business ownership: verified, or "we'll message a code to your Instagram, nothing to do yet"
- ABN: required. Type it and we show the registered business name from ABN Lookup to confirm (needs a free ABR GUID)
- Portfolio photo: required (see decision 3)
- Description, services and quote details: prefilled; **one "Looks right" confirm**, autosaved as they edit
- **Submit for review**

Target happy path (email given in chat): **3 screens + mail app, about 12 taps, 2 typed fields (code, ABN), no waiting**.

| | Today | Proposed |
|---|---|---|
| Screens (excluding mail app) | 4 | 3 |
| Agreement ticks | 2 (+ modal on some paths) | 1 |
| Save buttons | 4 | 0 (autosave) + 1 claim |
| Typed fields | email, code, ownership code, ABN | code, ABN (email prefilled when given) |
| Waiting for staff before verified | hours | none (email given) / hours (fallback) |
| Taps | ~22 | ~12 |

## 3. Combining email and ownership verification: security trade-offs

| Option | What proves ownership | Risk | Verdict |
|---|---|---|---|
| A. Today's channel code | Staff paste a code into the business's own Instagram/Facebook thread | Strong. Slow (hours), manual, and the vendor sees an empty code box | Keep, as the fallback |
| **B. Email the owner gave us in our chat** (`email_match`, already built) | The emailed sign-in code reaches the address the owner gave in our conversation | As strong as A: a forwarded or stolen link can't receive the code. Depends on staff recording the email as *owner-given* (not found online) | **Recommend as the default.** Outreach asks "What email should we set your listing up under?" after the vendor says yes |
| C. Reverse code: vendor sends us a code from the business account | The message arrives from the business account | Strong, but still needs staff to read DMs, and shows a code on the claimant's page | Not now |
| D. Claim link alone | Holding the link | Links get forwarded, screenshotted and previewed | Rejected |
| E. Published email or matching domain | — | Breaks your rule: never establishes ownership | Rejected (stays `email_review`, admin-checked) |

Unchanged: links are hashed, single-use, expire (recommend 14 days instead of 30), `no-referrer`, `noindex`; codes are rate-limited (5 tries, 72 h); every step stays in `vendor_listing_draft_events`; the approval gate stays in the database.

New hardening found while testing: the app resumes an account's open claim even after an admin revokes it (`src/lib/vendor-journey/server.ts:140`, the link trigger and the `one_open_claim_uq` index). Fix: ignore revoked claims in all three.

## 4. Agreements

One checkbox, three linked documents, wording unchanged. The records stay exactly as now: `record_legal_acceptance` writes each document's current version with a server timestamp and context (`vendor_onboarding`). The second checkbox on the Save screen and the "Before you continue" modal disappear for this path because the same documents are already recorded. Marketing consent stays separate and optional (Spam Act). **Needs your approval** (presentation change, no wording change).

## 5. Doing the work for the vendor

- Prefilled already: business name, category, area, event types, description, services and quote details. Keep vendors confirming, not typing.
- ABN Lookup: show the registered name and status to confirm, GST flag prefilled. Free; needs a GUID you register at abr.business.gov.au. Until then, checksum validation stays.
- Photos: today 3 for visual categories, 1 for service-led. **Decision 3** below.
- Never invented: prices, services, credentials, testimonials. Suggestions are labelled and editable; nothing is published without the vendor's submit and our review. No images reused without permission (the Save screen's photo-permission tick stays for photos we add for them).

## 6. Saving and resuming

- Autosave description and quote details (debounced, "Saved" indicator); ABN saves when valid; photos already save one by one with retry.
- Lost connection: a banner and retry, nothing cleared (the quote form already keeps values on errors).
- Switching Instagram → Safari or Facebook → Chrome: reopening the same link resumes the claim; after claiming, signing in with an emailed code on any device opens the checklist. Cookies are never assumed to move between browsers, and no auth tokens go in URLs.
- **I'll finish later**: the checklist stays; reminders (`listing_completion_reminders`) already exist and are off until you approve sending.

## 7. Trust on the claim page

Evntly branding and the evntlyapp.com domain; "Why you're seeing this: you said yes in our Instagram chat on 1 Dec, so we drafted this from your public profile"; Founding Vendor terms and pricing link; privacy and contact; **Not my business / Not interested / Something's wrong** as in-page buttons (not `mailto:`), which revoke the draft, log it and mark the prospect do-not-contact when they decline; no promises of enquiries or bookings; nothing sensitive asked before claiming.

## 8. Funnel measurement

Already tracked: claim link opened, claim started, email confirmed, listing created, ownership verified, listing submitted, listing published (approval), test and demo accounts excluded.

To add: prepared listing reviewed (scrolled or claim tapped), code requested, code failed, ABN added, first photo uploaded, photo upload failed, finish later, success screen shown. Stage-to-stage conversion, median time per stage and failure counts on the growth dashboard. Never in analytics: codes, claim tokens, emails, ABNs.

## 9. Decisions needed before building

1. Ownership: make *owner-gave-email* (`email_match`) the default, with the outreach question after a yes, and keep the channel code as the fallback?
2. Agreements: one consent checkbox for Terms, Vendor Service Agreement and Privacy Policy (wording unchanged)?
3. Photos to submit: 1 (3 recommended, reviewer can ask for more) or keep 3 for visual categories?
4. ABN Lookup: will you register the free ABR GUID, so I build the lookup behind a flag?

## 10. Plan once decided

All behind a new `CLAIM_FIRST` flag (off by default, staging first). Migrations only where needed (photo minimum if changed; revoked-claim hardening), each with a rollback. Tests: the release journey extended to the new path (new, returning, existing email, forwarded and expired links, duplicate claims, wrong codes, unauthorised ownership attempts, browser switching, interrupted claims, failed uploads, slow network, consent records, analytics), plus before/after screenshots at phone size. Then your real-device checks on Instagram and Facebook only.

Sources: [Airbnb host flow analysis](https://uxdesign.cc/how-airbnb-attracted-close-to-a-million-new-hosts-in-2022-4a7811b24b3d), [Airbnb Setup](https://news.airbnb.com/twice-as-many-new-hosts-are-matching-with-superhosts-with-airbnb-setup), [Fresha: create your online profile](https://www.fresha.com/help-center/knowledge-base/online-presence/266-create-your-online-profile), [Fresha: launch your workspace](https://www.fresha.com/help-center/academy/launch-your-workspace/getting-started), [ABR web services](https://abr.business.gov.au/Tools/WebServices), [ABR web services registration](https://abr.business.gov.au/Documentation/WebServiceRegistration).

---

## 11. Built and tested (1 Dec 2026, evening)

Decisions taken by Sai: email-first ownership (channel code as fallback), one consent tick, **1 photo to submit (3 recommended, by category)**, ABN Lookup behind a flag.

### What changed (branch `feat/claim-first-onboarding`, 6 commits on top of `integration/vendor-acquisition`)

| Area | Change | Flag |
|---|---|---|
| Claim page | Why we prepared it, Free to list + Founding Vendor terms link, privacy and contact; one form: the two existing consent sentences **word for word** under one tick, marketing separate (shared label), **Claim my profile** | `CLAIM_FIRST` |
| Ownership | Code goes to the email the owner gave us (`owner_provided`): nothing to type, and the code also verifies ownership (`email_match`). Otherwise typed email + channel code later. Published emails never prove anything | `CLAIM_FIRST` |
| Privacy | The owner's address is never in the page or echoed back (httpOnly cookie read only by the server) | `CLAIM_FIRST` |
| Saving | Right code on the same browser → listing saves itself (same claim RPC, checks, consent records) → **"Your business profile is saved!"** with honest statuses, Finish my profile / I'll finish later. Other browser or any error → today's Save screen and its own tick | `CLAIM_FIRST` |
| Decline | In-page Not my business / Not interested / Something's wrong (no `mailto:`): revoke + log + stop outreach | `CLAIM_FIRST` |
| Photos | 1 to submit in every category (migration); recommended 6 photographers/videographers, 3 visual, 2 DJ/MC/celebrant/planner; compressed in the browser, **location data (EXIF/GPS) removed** | migration |
| Quote vendors | Status page and dashboard no longer show a red "Add a package" when quote details are done | always |
| Description | Edits autosave; a prepared description needs one "Looks right: use it" | always |
| ABN | Error waits for 11 digits; ABN Lookup shows the registered name/status/GST to confirm | `ABR_GUID` |
| Hardening | Revoked claims can't block, be linked or be resumed (index, trigger, app) | migration |
| Funnel | claim_reviewed, code_requested, code_failed, claim_saved, finish_later, abn_added, photo_added, photo_failed, claim_declined; nothing sensitive in `detail` | `CLAIM_FIRST` |
| Fixes from phone checks | $ inside price fields; photo count; ownership-code wait explained; calendar; **quote details failed to save unless "Starting price" was picked (regression in a10c857, fixed in e994443)** | always |

Migration `20261208090000_claim_first` (+ rollback): applied, re-run, rolled back and re-applied on the local QA stack; `release_readiness()` and the deploy gate know it.

### Before and after (happy path, owner gave their email)

| | Before | After |
|---|---|---|
| Screens (+ mail app) | 5: claim, email, code, Save, finish | 4: claim, code, saved, finish |
| Agreement ticks | 2 (+ a modal on some paths) | 1 |
| Typed fields | email, sign-in code, ownership code, ABN | sign-in code (autofill), ABN |
| Waiting for staff | hours, for the ownership code | none |
| Photos to submit | 3 | 1 |
| Taps, claim to submitted | ~22 | ~13 |

Claim-to-saved in automation: 2–3 s per device profile, excluding the time a person takes to open their email. The 60-second and three-minute targets still need real people to time.

### Test results (all synthetic)

| Suite | Where | Result |
|---|---|---|
| Unit tests | local | **1,129 / 1,129** |
| Claim-first journey (`claim-first-journey.mjs`) | local QA stack, real Chromium + WebKit, iPhone Safari / Instagram iOS / Android Chrome / Facebook Android profiles (**emulated**) | **55 / 55** |
| Release journey, flag off (regression) | local QA stack, same 4 profiles | **74 / 74** |
| Real iOS Safari (iOS Simulator), current release flow | hosted staging | passed end to end |
| Real phone (Sai, desktop Chrome + Instagram iPhone), current release flow | hosted staging | passed; found the $ field, photo-count, code-wait and calendar issues (fixed) |

Covered by the claim-first journey: new vendors on 4 profiles; typed email; forwarded link (address never shown, guessed code refused, nothing claimed, owner still claims); wrong code; switching browsers mid-claim (consent asked again, saved once); returning account; expired link; decline; consent records with versions (Terms, Privacy acknowledged, Vendor Service Agreement, fee schedule); revoked-claim hardening; funnel steps and no codes/emails/tokens in analytics.

Not yet tested: the claim-first flow on hosted staging and on real phones (needs the preview deploy and staging migration below); a slow-network run; an automated accessibility scan.

### Found and not changed (follow-ups)

- When someone switches browser mid-claim, the account's legal prompt already covers the Vendor Service Agreement, but the Save screen still asks for its tick: one redundant tick on that fallback path.
- Other `$` fields outside onboarding were already handled; budget tracker and planner amounts keep their placeholders.
- Claim links default to 30 days; 14 is recommended (needs your OK).
- Founding Vendor wording on the claim page only links to the existing terms page; it doesn't restate them.

### To go live (your approval at each step)

1. Staging: apply `20261208090000_claim_first` to evntly-staging and deploy a preview of this branch with `CLAIM_FIRST=on`; re-run the claim-first journey there.
2. Real phones (you): Instagram in-app on iPhone and Facebook Messenger, each from a draft prepared with your own email as the owner's email.
3. Production: migrations before the app (deploy gate), flag off first, then `CLAIM_FIRST=on`. Rollback: flag off (instant); migration rollback file if needed.
4. Outreach: add the email question after a "yes" (`.claude/skills/evntly-outreach-drafter/references/claim-first-email-ask.md`).

---

## 12. Hosted staging validation (1 Dec 2026, night)

Staging: migration `20261208090000_claim_first` applied, rolled back and re-applied on evntly-staging (existing 16 listings, 31 photos, 40 drafts unchanged; deploy gate OK with 9 migrations). Previews of this branch with `CLAIM_FIRST` on and off. Synthetic vendors only.

| Suite | Result |
|---|---|
| Claim-first, hosted, 4 emulated phone profiles | 42/45 on the full run (4 complete journeys claim → submitted with 1 photo; consent; email_match; 3 axe scans clean; 8/8 security; interruptions; slow 3G; analytics). The 3 misses were test hooks, each verified another way: GPS removal with a 12 MP GPS photo (stored 2560×1920, no GPS, WebKit + Chromium); offline upload message + retry (WebKit, local). The final preview's run repeated every security, interruption and analytics check green; its journeys were blocked by Supabase's auth rate limit on the test's own admin sign-ins (one IP, hundreds of sign-ins). |
| Existing flow, flag off, hosted | 72/74 (2 = Vercel preview login blocking WebKit prefetch in the test browser) |
| Claim-first with real email, local | see the final run in the PR description |
| Unit | 1,129/1,129 |

Found on staging and fixed: duplicate listings from simultaneous saves (database guard in the link trigger); signed-in claim stuck on `/continue`; signed-in claim of a draft without an email blocked by a required field; double consent prompt on the claim page; silent failure for refused email addresses; iPhone photos not compressed (GPS kept); dropped-connection uploads silent; raw "Load failed" text; 2 contrast issues.

Measurement: `docs/vendor-acquisition/claim-first-funnel.sql` (time to claim and to submit, with vs without an owner-given email; synthetic accounts excluded). Reserved test domains are excluded from vendor counts in the app and (since 2 Dec) in every acquisition-truth SQL query.

Outreach: `.claude/skills/evntly-outreach-drafter/references/claim-first-email-ask.md`.

---

## 13. Pilot rollout plan (production, 5–10 interested vendors, needs your approval)

**Mode.** `CLAIM_FIRST=pilot`: only invitations ticked **Claim-first pilot** in Admin → Vendor drafts get the new journey. Every other invitation, and every self-serve vendor, keeps today's flow. Nothing changes for anyone until you tick the box on a draft.

**Order (each step needs your go-ahead):**

1. Merge, then apply the 9 release migrations to production (deploy gate: `scripts/release/check-db-ready.mjs`). Migrations go in before the app.
2. Deploy with `CLAIM_FIRST=off`. Smoke-check: home, vendor sign-in, an existing vendor's dashboard.
3. Switch to `CLAIM_FIRST=pilot` (env change + redeploy). Prepare one draft for a team inbox, tick the pilot box, claim it on a real iPhone (Instagram → Open in browser), then revoke it.
4. Invite 5–10 vendors who have said yes in a DM, over about a week. Ask for the email with the approved line (`claim-first-email-ask.md`). Don't chase.
5. Review after 7 days, or as soon as 5 pilot vendors have reached "submitted" or gone quiet for 3 days.

**Scorecard:** `docs/vendor-acquisition/claim-first-pilot-scorecard.sql` (read-only; one row per measure with vendor counts, denominators and percentages). Its cohort is the list of selected interested businesses, so vendors who never give an email or never get a link are counted. **Where each vendor stops:** `claim-first-pilot-journeys.sql`. Both are checked against synthetic fixtures with known answers (`tests/e2e/real-supabase/reporting-fixtures.sh`).

**Pass mark (Sai, 3 Dec 2026):** the flow is ready to go wide when **7 or more of 10 invited vendors submit without our help** (scorecard row "finished without our help": submitted, with no manual code, setup request, new-link or removal request, or email review). Below 7 in 10, fix where they stopped before inviting more. One day after each vendor gets their link, message them once: "where did you get stuck?", and note the answer next to their journey.

| Measure | How | Go-wide signal | Stop/rethink signal |
|---|---|---|---|
| **Finished without our help** | submitted with no staff help / invited | **≥ 70 % (7 of 10)** | < 50 % |
| Interest → email | owner gave email / invited | ≥ 70 % | < 50 % (the question is costing us; send links without asking) |
| Email → claim | claimed / gave email | ≥ 70 % | < 40 % |
| Claim → submission | submitted / claimed | ≥ 60 % | < 30 % |
| Submission → publication | approved / submitted | ≥ 80 % | quality rejections > 2 |
| Median completion time | link opened → submitted | ≤ 24 h | > 72 h |
| Technical failures | `code_failed`, `photo_failed`, error reports | 0 blocking | any vendor who couldn't finish because of a bug |
| Staff intervention | manual codes, done-for-you requests, new-link requests | ≤ 1 in 3 vendors | most vendors needed us |

Also read every pilot vendor's journey by hand (draft events + listing) and note where they paused. If a number is borderline with so few vendors, extend the pilot rather than decide.

**Go wide:** `CLAIM_FIRST=on` (all prepared invitations). Self-serve sign-up is unaffected either way.

**Rollback, fastest first:**

1. `CLAIM_FIRST=off` and redeploy (minutes). New invitations use the existing flow. Vendors who already claimed or submitted carry on as normal: the dashboard, finish and save pages don't read the flag (tested on hosted staging with a flag-off preview).
2. Revoke any unclaimed pilot invitations in Admin → Vendor drafts if their links shouldn't work at all.
3. Only if the database change itself is at fault: `supabase/rollbacks/20261208090000_claim_first.down.sql`. Tested inside a transaction on local and staging (`tests/e2e/real-supabase/claim-rollback-impact.sh`): listings, photos and consent records are untouched; claim-first funnel rows and new-link requests move to `archive.*` tables instead of being deleted. Limitation: after this rollback the old 3-photo rule is back, so a 1-photo listing still waiting for review can't be approved until it has 3 photos (or the migration is re-applied).

---

## 14. Reporting definitions (2 Dec 2026)

Separate counts, not one funnel; full rules and changelog in `.claude/skills/evntly-acquisition-truth/SKILL.md`, query `sql/vendor_kpis.sql`. Headline KPI: **genuine published Sydney vendors**. "Completed" now means the category's mandatory requirements (1 quality photo minimum). The old definition (approved + 3 photos + package) is kept as `legacy_completed`, so earlier reports stay comparable. "Optimised" = published with 3+ photos (recommended, never required).

---

## 15. Hosted staging results (2 Dec 2026, final builds)

Previews: pilot `evntly-czpr3pwi9` (alias `evntly-staging-claim.vercel.app`, `CLAIM_FIRST=pilot`), flag off `evntly-3y3z5ixk3`. Migration re-applied with `link_requested` (roll back → apply → roll back → re-apply; 69 listings, 73 photos, 133 drafts unchanged; readiness 9/9).

| Suite | Result |
|---|---|
| Claim-first hosted, pilot mode (`claim-first-hosted.mjs`, with `OFF_BASE`) | 63/63 |
| Current flow, flag off (`release-journey.mjs`) | 74/74 |
| `claim-concurrency.sh` | local 8 → 1 listing; staging 15 reached the DB (pooler cap) → 1 listing |
| `claim-rollback-impact.sh` | 7/7 local and staging |
| Unit | 1,225 |

Found and fixed: pilot mode recorded no claim-first funnel events (gate allowed only `on`); the rollback deleted pilot funnel history (now archived) and could fail on cancelled + open claims. Test infrastructure: WebKit uploads bypass Playwright routing (go offline instead); Vercel bypass cookie on every context; description check waits for the database (autosave); hit test ticks the box first.

Known and not caused by this release: WebKit reports Next.js route prefetches cancelled by a navigation as "…?_rsc=… due to access control checks" (reproduced on production evntlyapp.com, 2 Dec). The flag-off suite reports them separately; any other page error fails.

Report: https://claude.ai/artifact/Fsoj9aBvcd8zxwR4syQtbS · phone checks: https://claude.ai/artifact/6poiUwfiaq6sszTfqsPiEL

---

## 16. Release readiness (2 Dec 2026, final)

### Feature-flag isolation (checked in code and the migration)

| Change | `off` | `pilot` | `on` |
|---|---|---|---|
| Claim-first claim page, one consent tick, emailed code = ownership (email_match) | no | ticked invitations only | all invitations |
| Untagged invitations | today's flow | **today's flow** (hosted 5f) | claim-first |
| Claim-first funnel events | not recorded | recorded (fixed 2 Dec) | recorded |
| Expired / claimed / cancelled invitation pages, "Ask for a new link" | today's page | yes | yes |
| Legal prompt hidden on the claim page (consent is in the form) | no | yes | yes |
| Visitor id stored on the invitation at "Claim my profile" | no | yes | yes |
| **One photo to submit (all categories)**: DB `min_photos_for` + app | **yes, from the migration** | yes | yes |
| One listing per claim; cancelled claims ignored (DB) | yes, from the migration | yes | yes |
| New invitations last 14 days (admin action) | yes | yes | yes |
| No bottom bar on sign-in / save / saved (claim page in claim-first only) | yes | yes | yes |
| No second agreement tick on the fallback Save screen (server-checked) | yes | yes | yes |
| Finish page: one done-for-you offer, description autosave, photo compression + GPS removal, upload error message, quote-save and $ fixes | yes | yes | yes |
| Decline on the claim page = staff-confirmed request | n/a (claim-first page only) | yes | yes |
| Ownership rules for existing flows (email_match, channel code, approval gate) | unchanged (previous release) | unchanged | unchanged |
| Reporting SQL | independent of the flag | | |

So with the flag off, vendors still see changes, but only release-wide improvements and fixes, never the claim-first journey. The one rule change for everyone is **one photo to submit**, which applies from the moment the migration runs, whatever the flag. That matches the approved photo decision. Turning the flag off doesn't bring back the 3-photo rule; rolling back the migration does.

### Previously open issues: evidence

| Issue | Status | Evidence |
|---|---|---|
| Bottom navigation covering the claim button | Resolved | Hosted 5a: no nav on claim or saved; "Claim my profile" hit-tested as fully visible and tappable (iPhone profile). Real phone: check 1 step 1. |
| Duplicate wording | Resolved | Hosted 5a: "Free to list" ≤ 1; done-for-you offer exactly 1 |
| Repeated agreement in the fallback flow | Resolved | Hosted 5g: "already accepted", no tick, consent rows 5 → 5 |
| Staging email redirect | **Not resolved** | Staging Site URL still `evntly-r9d3fyhaz` (read 2 Dec from an admin-generated link). Needs `set-staging-auth.sh` with your token. |
| 14-day expiry and secure reissue | Resolved | Hosted 5c–5e (expired, ask once, reissue rotates the token on the same draft, cancelled refused) |
| Outreach template integration | Resolved, uncommitted on your side | `claim-first-email-ask.md` on the branch; one bullet in your uncommitted `templates.md` (only difference from your backup) |
| Mobile browser switching | **Not resolved until the phone checks** | Emulated: "closed before claiming, back later in Safari" and "came back on another device" pass. Real Instagram → Safari = phone check 1 |

### Security (2 Dec)

- **Fixed:** someone holding a forwarded link could revoke the owner's invitation and mark the business do-not-contact from the claim page. Now a decline is only a request: logged once a day, the team is emailed, and staff confirm in the original chat. Hosted: the invitation stays valid, the prospect isn't marked, and the genuine owner can still claim.
- **Authorisation:**
  - cancel (revoke), reissue, verify ownership, reject ownership: admin + MFA server actions;
  - "Ask for a new link": logs only, and the new link goes to the original chat, never to the requester;
  - claim: requires the bound owner email (email_match) or a channel code;
  - the draft guard forbids changing owner details or permission after preparation (seen in testing).
- **Secrets:** the release diff contains no keys, only the public local-demo anon key and staging's publishable key. Service-role keys stay in `~/.evntly-staging.env`. Production access in this work was read-only.
- **Privacy:** pilot attribution uses the existing first-party visitor id, with no new data. Reporting returns no emails. The pilot cohort file is git-ignored.

### Final automated results

| Suite | Result |
|---|---|
| Claim-first hosted, pilot mode, final build `evntly-17sib8uqh` | **67/67** |
| Current flow, flag off (`evntly-3y3z5ixk3`) | 74/74 (built before the decline fix, which only touches the claim-first page) |
| Reporting fixtures (KPIs, scorecard, journeys, empty cohort) | 30/30 |
| Concurrency (DB) / rollback impact | 1 listing from 8 and 15 simultaneous saves / 7/7 |
| Unit | 1,235 |
| Production smoke (read-only, today's production) | 14/15: the vendor sign-in page ships with this release |
