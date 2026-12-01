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
