# Draft-first vendor acquisition: audit, plan and 10-vendor pilot (7 Dec 2026)

Brief: Discover → Create → Invite → Claim → Publish. KPI: approved, live listings.
Status: **audit and plan only. Nothing built, nothing contacted, no production data changed.**
Numbers are from production, read-only, 7 Dec.

## 1. What already exists (reuse, don't rebuild)

About 80% of the draft-first system is already live. What stops it running draft-first today is one deliberate rule, not missing code.

| Stage | Already built | Where |
|---|---|---|
| **Discover** | Discovery engine: gap-category × Sydney-region query plan, robots.txt, 2 s/host, 3 pages/site, 100-point A/B/C qualifier, daily cap 100, spend cap, dedupe against prospects, listings, drafts, accounts and the waitlist on name, domain, IG, ABN, email and person | `src/lib/acquisition/discovery/*`, `discovery_find_duplicates()` |
| **Create** | `vendor_research_previews`: a listing-shaped private draft with **evidence (source URL) for every field**, confidence, missing fields, Sydney/activity verdicts. Service role only | migration `20261204090000` (on prod, **0 runs so far**) |
| **Invite** | Claim links: 256-bit token, hashed, 30-day expiry, single use, revocable, `noindex`. "Link sent / opened" tracking | `vendor_listing_drafts`, Admin → Vendor drafts |
| **Claim** | Preview before sign-up, edit, sign-up (email code or Google/Apple), ABN + Vendor Agreement, ownership check (email match, or an `EV-` code sent from the business's own channel; the DB refuses approval without it) | `/become-a-vendor/claim/[token]`, `enforce_claim_ownership_on_approval` |
| **Publish** | Owner submits → admin approval → completion gate (3 photos + 1 package). Nothing public before that | existing |
| **Measure** | Live Vendors dashboard + nightly snapshot (#126), vendor-journey table in Admin → Vendor drafts | `acquisition_funnel_snapshots` |
| **Recover** | 24h/72h listing reminders cron, recovery queue | `listing-reminders`, `vendor_recovery_queue` |

Evidence it works when people get a link: 16 prepared drafts, 16 links sent, 6 opened, 5 claimed and owner-verified (Hire For Style is the 16th, sent today).

### The one rule that blocks draft-first
A research preview can become a claimable draft **only with documented permission** (the owner's quoted "yes"), enforced in the database (`vendor_listing_drafts_assisted_permission`, `vendor_research_previews_promotion_gate`). You set that rule in the 7 Dec audit ("No draft is prepared without the second [permission]"). Draft-first means changing it, and **that's your decision, not a code fix** (D1).

### Other findings
- **377 prospects, ~200 researched but never contacted**, most of them in gap categories. Discovery isn't the bottleneck: we already have more verified leads than we can invite.
- **Category values are messy** (`Photographer` / `photographer` / `Photographer / Videographer`, `DJ` / `dj` / `DJ / MC` …), so category counts and dashboards undercount. One clean-up migration fixes this.
- Only ~20 uncontacted prospects have a **published business email**. Most are Instagram-only, and cold Instagram DMs are paused (your 7 Dec decision).
- Known mobile friction: claim links opened **inside the Facebook in-app browser** have failed before (Kris Leigh, 1 Dec).

## 2. Compliance limits (these shape the design)

| Topic | Limit | Design consequence |
|---|---|---|
| **Spam Act 2003** | A first message with a claim link is a commercial electronic message. It needs consent: inferred consent from a conspicuously published business address, with the message relevant to their business and no "no marketing" notice. Plus sender identification and an unsubscribe. Whether IG/FB DMs count is ACMA's open question. | Email to **published business addresses** is the clean channel. Every first message identifies Evntly and offers an easy "no thanks". IG/FB cold DMs only if you lift the 7 Dec pause (D2). |
| **Privacy** | Sole traders' business details can be personal information. Collect only what a listing needs, from their own public pages, and delete what isn't used. | Previews hold business facts only, with sources. **Unclaimed drafts are deleted after 30 days.** "Delete my draft" on the claim page also sets do-not-contact. |
| **Copyright** | Their photos are theirs. | **No photos copied into drafts.** The owner uploads, or picks from their own posts after claiming. |
| **Truthfulness (ACL)** | No invented prices, reviews, packages or qualifications, and no implied demand (0 quote requests in the last 30 days). | Price only if published (with its source), otherwise "Custom quote". Messages never mention bookings or leads. |
| **Platform rules** | Meta bans automated cold DMs. | People send DMs by hand. The AI conversion agent drafts replies; it doesn't send them. |

## 3. Plan: smallest set of changes

| # | Change | Size | Notes |
|---|---|---|---|
| B1 | **Draft-first basis**: new `prepared_basis` on drafts (`owner_yes` \| `draft_first_invite`). A `draft_first_invite` draft needs a recorded contact basis (published address + URL), not a yes. Ownership checks are unchanged (email match or `EV-` code). | M, 1 migration | Staging first, then prod with your approval |
| B2 | **Preview → draft in one click**: Admin → Vendor acquisition, "Prepare draft + link" on an approved preview. Copies only evidenced fields; description written by `assist.ts` from verified facts | S | Reuses `adminCreateAssistedDraft` |
| B3 | **Claim page trust copy + opt-out**: "We prepared this privately from your website. It isn't public. Edit, claim, or delete it." One-tap **Delete and don't contact me** → revoke + DNC | S | |
| B4 | **30-day purge** of unclaimed draft-first drafts (pg_cron) | S | |
| B5 | **In-app browser fix**: detect IG/FB webviews on the claim page, show "Open in Safari/Chrome" and keep the token across the switch | S | Test on real phones in the pilot |
| B6 | **Dashboard**: add draft-first cohort stages (drafted → invited → opened → claimed → submitted → approved → live), conversion %, **A$ per live vendor**, and a "needs help" list (opened but not claimed > 48h, claimed but stuck) | S | Extends Live Vendors (#126) |
| B7 | **Conversion agent (draft-only)**: reads replies, drafts answers from the objection playbook and the verbatim pricing lines, flags stalls, escalates anything legal, payment or angry to you. Sends nothing | M | Uses the approval-queue design. ManyChat stays deferred |
| B8 | **Category clean-up** migration (normalise to the 11 enum values) | S | |

Order: B1–B5 → **pilot** → B6 → B7. B8 any time.
Every step: engineer agent in a worktree, QA/security review, tests, staging, then you push (agents never push).

## 4. First message (revised from your draft)

Your draft is good. Changes: name the business detail, say it's private, give an easy no, and don't say "socials" unless we used them.

> Hi [Name]! I'm Mohnish, founder of Evntly (evntlyapp.com), a new Sydney marketplace for events. [One real detail, e.g. "Your native-flower table arrangements for 50th birthdays are lovely."]
>
> To save you starting from scratch, I've put together a private draft listing from your website. It isn't public, and you can review, edit and claim it for free here: [claim link]
>
> If it's not for you, just say so and I'll delete it 😊

Email version adds: "Sai Mohnish Golem · Evntly · Sydney NSW · ABN 49 193 658 959" and "Reply 'no thanks' and I won't email again."
Vendors so far know you as **"Sai"** (every DM since 25 Nov). Pick one name (D4).

## 5. The 10-vendor pilot

Chosen from verified, uncontacted prospects in gap categories (0–1 live). Each has its own website and no Evntly account. Already excluded: Riso (dropped), PTYP (your email), Your Memorable Moment (inactive), Jinny Um (IG gone). Each one is **re-checked before drafting** (still active, Sydney, no account, no DNC).

| # | Business | Category (live now) | Area | Score | Channel today |
|---|---|---|---|---|---|
| 1 | Ivy Floral & Co | Florist (0) | Epping | 74 B | IG |
| 2 | Events Florist | Florist (0) | Sydney | A | **published email** |
| 3 | Maureen Thorpe Wedding Celebrant | Celebrant (0) | Campbelltown | 65 B | website form |
| 4 | Liz Watson Celebrant | Celebrant (0) | Erskineville | 64 B | website form |
| 5 | Smokehouse BBQ Catering | Caterer (0) | Surry Hills | 74 B | IG |
| 6 | The Blonde Butler | Caterer (0) | Sydney | 70 B | IG |
| 7 | Zenity Events | Event planner (0) | Western Sydney | A | **published email** |
| 8 | NPM Events | Event planner (0) | Prestons | 72 B | IG |
| 9 | CCT Sydney (Cups, Cakes & Things) | Cakes (1) | Minto | 73 B | IG |
| 10 | Together with JO | MC (1) | Cabramatta West | 72 B | IG |

Only 2 of the 10 have an email channel. If cold IG DMs stay paused, the pilot needs either your OK for IG (D2) or a re-check of the other 8 for published business emails.

Pilot steps: drafts on **staging** first (end-to-end test with a test account, on iPhone Safari plus the IG and FB in-app browsers) → you review all 10 drafts → prod drafts → you approve each first message → send by hand at a few a day → measure for 14 days.

Success bar for the pilot: of 10 invited, at least 5 open, 3 claim and **2 live** within 14 days. Below 1 live, we stop and rethink.

## 6. Daily targets (after the pilot, if it passes)

Your targets (50 discovered → 30 qualified → 20 drafts → 10 invites → 2–3 live) are reasonable for discovery and drafting. **Invites are the limit**: 10 a day is fine for email to published addresses (cap 20). For IG/FB, it depends on D2 and on your 10am session's 5-send cap. Start at 5 invites a day, then raise if open and claim rates hold.

## 7. Cost (pilot, A$30 cap)

| Item | Cost |
|---|---|
| Brave Search API (needs your account) | ~A$0–5/month (US$5 monthly credit) |
| ABN Lookup | free |
| Anthropic API for descriptions and the agent | ~A$5–15 for the pilot |
| Vercel / Supabase | existing plans |
| **Pilot total** | **under A$20** |

## 8. Decisions needed

- **D1. Draft before the yes?** Approve `draft_first_invite` drafts: private, deleted after 30 days, with a delete-and-opt-out button. This reverses the 7 Dec "no draft without permission" rule.
- **D2. Channels for first contact:** email to published business addresses only (recommended, clean under the Spam Act), or also lift the 7 Dec pause on cold IG/FB DMs for these invites?
- **D3. Photos:** none copied; the owner adds their own (recommended).
- **D4. Your name in messages:** "Mohnish" or "Sai"?
- **D5. Build go-ahead:** B1–B5 on a branch, staging first, then the 10-vendor pilot.
- **D6. Brave Search account** for daily discovery (optional for the pilot; we already have ~200 verified leads).
