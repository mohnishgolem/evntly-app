# Evntly: marketplace-first plan (after the 44Degrees consultation, 1 Dec 2026)

**Objective:** acquire enough genuine vendors to serve customers, generate real bookings and prove Evntly works as a marketplace. Anything that doesn't support that waits.

**Status of this document:** prepared by Claude for Sai. Nothing here has been pushed, merged, deployed, migrated, sent, posted or bought. Numbers are from production, read-only, on 1 Dec 2026, using the `evntly-acquisition-truth` rules (test accounts, sample listings and duplicates excluded).

---

## 1. Where we are today (production, read-only)

| Measure | Number | Note |
|---|---|---|
| Genuine approved listings | **17** | photographer 8, DJ 4, videographer 3, caterer 1, MC 1 |
| Genuine **live** listings (approved + complete) | **13** | photographer 7, videographer 3, DJ 2, MC 1 |
| Approved but incomplete | 4 | DJ 2, caterer 1, photographer 1 |
| Categories with ≥ 3 live | **2 of 11** | photographer, videographer |
| Sample (demo) listings shown to customers | **14** | `HIDE_SAMPLE_LISTINGS` is not set in Vercel production |
| Vendor accounts without a listing | 5 | |
| Prospects: interested / contacted / researched | 42 / 103 / 157 | 25 of the 42 interested are photographers (category already full) |
| Events created (all time) | 10 | 7 of 10 are birthdays |
| Quote requests | 6, **all expired, none answered** | Oct 2026, photographer/DJ/caterer |
| Confirmed bookings | **0** | bundle bookings 0 |
| Page views, last 30 days | home 564, founding 503, explore 149, vendor profiles 175, `/plan` 35 | |

What this says: supply is thin outside photography, and the one demand signal we have (6 quote requests) got no vendor response. Vendor responsiveness is as important as vendor count.

---

## 2. Audit: what already exists (do not rebuild)

| Area | Exists | Where |
|---|---|---|
| Vendor acquisition release (7 workstreams, 7 migrations, deploy gate, rollback) | Built and tested on rebuilt staging; **NO-GO** until hosted staging app, real devices and Magic link template | `integration/vendor-acquisition`, `docs/vendor-acquisition/RELEASE-HANDOVER.md`, `GO-NO-GO-1-dec.md` |
| Discovery → research → dedupe → private preview → permission → claim link → claim → ownership verification → approve → publish | Built (PR #109 + workstream C) | `/admin/vendor-acquisition`, `vendor_research_previews`, `vendor_recovery_queue`, `vendor_listing_drafts` |
| Recovery queue for interested prospects and incomplete accounts | Built (C) | admin workspace |
| Listing builder without an account, passwordless sign-in, single vendor entry, 3-screen claim | Built behind flags | B1–B4 |
| Quote-only pricing, optional price ranges, per-category photo minimums | Built (`feat/quote-profile`) | `LISTING_QUOTE_PROFILE` |
| Event planner (two-question start, guest preview, event board, smart matching, quotes, bookings) | Live | `/plan`, `/dashboard/events/*` |
| Funnel analytics (page views, funnel events, planner events, verified vendor funnel) | Live; claim funnel behind `CLAIM_FUNNEL_EVENTS` | `page_views`, `funnel_events`, `planner_events`, Admin → Growth / Analytics |
| Sample listing handling (badge, contact refused, `HIDE_SAMPLE_LISTINGS`) | Live, but flag off in production | `src/lib/sample-listings.ts` |
| Bundles | Off the navigation (`BUNDLES_PUBLIC = false`) but pages and actions still reachable | `src/app/bundles`, `src/lib/actions/bundles.ts` |
| One account for customer and vendor | Partly: data is owned by the user id; role upgrades customer → vendor one way; navigation follows the single role | see `2026-12-01-unified-account-plan.md` |
| AI agents (vendor acquisition, marketing, engineering, chief of staff) | Live, read-only, targets were "200 by 30 Nov" | `.claude/agents`, `.claude/skills` |

## 3. Gap analysis against Jarrah's recommendations

| Recommendation | Gap found | Done in this pass | Still to do |
|---|---|---|---|
| 40–50 genuine vendors, 3–5 per category | Agents, reports and chief of staff still targeted 200 sign-ups by 30 Nov | Targets, agents, skills changed; **live category coverage** in admin + SQL | Run it daily |
| Vendor CTA hard to find | Only "List your business" was in the dark section near the bottom of the homepage; header had Sign up / Log in only | Header pill (phones too), journey chooser under the hero, drawer section, `Create my free listing` | Ship |
| "Create" vs "Claim" | General CTAs said "Claim my free listing" | Changed to "Create my free listing"; "Claim" kept for prepared personal links | — |
| CTA attribution | Homepage vendor button went to `/founding-vendors` with no tag | Every vendor CTA → `/become-a-vendor?utm_content=<placement>` + `vendor_cta` event | Check in Admin → Growth after release |
| One account, switch modes | Navigation follows a single role; messages page decides perspective by role | Audit + plan (no database change needed) | Implement (P1, own branch) after approval |
| Prepared listings | Built (#109 + C) | Coverage report points the workspace at the right categories | Release |
| Remove bundles | Pages and actions still reachable by URL | Switched off as a whole, reversible | Ship; privacy policy mentions bundles (legal wording, needs your approval) |
| Demo inventory | 14 samples live next to 17 real; planner suggestions ignored the flag | Hidden by default; planner fixed | Ship, or set `HIDE_SAMPLE_LISTINGS=true` in Vercel now |
| Stop paid vendor acquisition | Meta ROI skill still framed for restarting vendor ads | Marked not a priority; next paid test is a customer campaign | — |
| Niche customer campaign | Not started (correctly) | Readiness assessment, landing recommendation, budget scenarios (§7) | Wait for inventory |
| Measure bookings, not sign-ups | Reports led with sign-ups | Reports now lead with live vendors, then enquiry → quote → booking as separate numbers (§8) | Two small tracking gaps (§8) |

## 4. Prioritised roadmap

**P0 (now)**
1. Finish the integrated vendor acquisition release: hosted staging app deploy + checklist, real-device check, Magic link template, then Day 0 migrations, PRs in order, flags (`RELEASE-HANDOVER.md`). Unchanged by this plan.
2. Homepage CTAs (`feat/home-vendor-cta`): independent of the release, can ship first.
3. Recover interested vendors and incomplete accounts (coverage report + recovery queue): 4 approved-incomplete listings, 1 draft, 5 accounts without listings, 17 interested prospects outside photography.
4. Turn sample listings off in production (env var now, or `fix/demo-listings-out`).

**P1**
5. Unified account (plan ready; app-only change, no migration).
6. Category coverage report (`feat/category-coverage`, built on C).
7. Hide bundles (`feat/hide-bundles`).
8. Discovery and prepared listings for thin categories (uses C as built).

**P2**
9. Kids' birthday landing journey on top of `/plan` (no new booking or payment features).
10. Customer campaign, once §7 readiness is met.
11. Booking conversion analytics gaps (§8).

**Deferred:** referral programmes, Google review imports, new bundle features, dashboard redesigns, the AI phone agent, anything that doesn't help vendor acquisition or booking conversion.

---

## 5. Vendor acquisition plan: 13 → 50 genuine live vendors

Targets per category (also in `src/lib/acquisition/coverage.ts` and `category_coverage.sql`): every launch category at least 3; aim 45; stretch 50.

| Priority | Category | Live now | Aim | Warm pipeline today | Next step |
|---|---|---|---|---|---|
| 1 | Decorator (birthday) | 0 | 5 | 2 interested, 22 contacted | Prepare listings for the 2 interested; one follow-up to contacted balloon/backdrop businesses |
| 2 | Caterer (birthday) | 0 | 5 | 1 approved, incomplete | Finish that listing; research Western Sydney caterers (no pipeline yet) |
| 3 | Cakes & desserts (birthday) | 0 | 5 | 8 contacted, 17 researched | Contact researched cake makers; prepared-listing offer |
| 4 | Event planner (birthday) | 0 | 4 | 3 interested, 1 draft | Prepare listings for the 3 interested; nudge the draft |
| 5 | Makeup artist | 0 | 4 | 2 interested | Prepare listings |
| 6 | DJ (birthday) | 2 | 4 | 2 approved-incomplete, 3 interested | Finish the 2 incomplete first |
| 7 | Florist | 0 | 4 | 1 interested, 9 contacted | Prepare listing for the interested one |
| 8 | Celebrant | 0 | 3 | 3 contacted, 5 researched | Contact researched |
| 9 | MC | 1 | 3 | 2 interested | Prepare listings |
| 10 | Videographer | 3 | 3 | 4 interested | Covered; onboard interested only if they ask |
| 11 | Photographer | 7 | 5 | 25 interested | **Full.** Don't recruit; tell interested photographers we'll be in touch as demand grows |

**How (all existing tools):**
1. Week 1: recovery. 4 approved-incomplete listings + 1 draft + 5 accounts without a listing → nudges from the recovery queue (`evntly-listing-followup`). Expected +3 to +5 live.
2. Weeks 1–3: interested prospects outside photography (17) → ask permission to prepare their listing → prepared listing → personal claim link ("Claim my free listing" is correct here). At the measured ~15% warm conversion from earlier work, and higher with a prepared listing, expect +5 to +8.
3. Weeks 2–6: discovery for categories under 3 (decorators, cakes, caterers, planners first) via the C workspace, permitted public sources only, with source attribution; previews stay private until the owner says yes. About 10–15 qualified per category to land 3–5.
4. Every week: drop or park categories that reach their maximum; never count a preview or draft as inventory.
5. Responsiveness test before a vendor counts as "active": answer a test enquiry or confirm availability within 48 h (§8).

Realistic pace with founder time of about an hour a day: **25–30 live by end of December, 40–50 by end of January**. This is an estimate, not a forecast; the coverage report will show the actual pace.

**Separate from the Founding Vendor programme.** Its 200 places and the perks promised (badge, shown first) are unchanged and remain a programme, not a target. Nothing in this plan changes vendor terms.

**Never:** invent reviews, prices, credentials or services; publish a prepared listing without permission, ownership verification and approval; contact anyone without your approval; use paid vendor acquisition.

---

## 6. Changes made in this pass (local branches, not pushed)

| Branch | Base | What | Tests |
|---|---|---|---|
| `feat/home-vendor-cta` | `origin/main` | Header (List your business / Log in / Start planning), journey chooser, drawer business section, "Create my free listing", CTA attribution | 1,013 unit tests pass; typecheck, lint clean; screenshots |
| `feat/hide-bundles` | `origin/main` | Bundles off as a whole (`BUNDLES_ENABLED=on` restores), no data deleted | 1,013 pass |
| `fix/demo-listings-out` | `origin/main` | Samples hidden by default (`SHOW_SAMPLE_LISTINGS=true` for dev/staging/e2e), planner suggestions exclude them | 1,011 pass |
| `feat/category-coverage` | `feat/vendor-discovery-engine` | Category coverage in the admin acquisition workspace | 1,074 pass |
| `feat/unified-account` | `feat/home-vendor-cta` | One account, planning ↔ business switch (no migration) | 1,036 pass; browser-verified locally |
| `docs/growth-strategy-50` | `feat/ai-agents-phase1` | This document, unified account plan, agent/skill targets, `category_coverage.sql` | docs only |

None of these needs a database migration. None changes the integrated release branches.

---

## 7. First customer campaign: kids' birthday parties, Western Sydney

**Recommendation: yes to the niche, not yet to the spend.** Birthdays are already 7 of the 10 events people created, so the niche matches real intent. But today a birthday planner in Western Sydney would find no live decorator, cake maker, caterer, event planner or entertainer, 2 live DJs and 7 photographers, and the only enquiries we've had went unanswered. Sending paid traffic now would teach us nothing except that we lack vendors.

### Readiness checklist (all must be true before spending)

- [ ] Integrated vendor acquisition release live (P0)
- [ ] Sample listings hidden in production
- [ ] Bundles switched off
- [ ] Homepage CTAs live
- [ ] At least **3 live, responsive** vendors in each of: decorator, cakes & desserts, DJ (or entertainer), photographer; at least 2 caterers; service areas covering Western Sydney (Parramatta, Blacktown, Penrith, Liverpool, Campbelltown)
- [ ] Each of those vendors answered a test enquiry within 48 hours
- [ ] `/plan` journey tested end to end on a phone for a birthday: date → suburb → budget → services → vendors → quote requests → manage in planner → vendor confirms booking
- [ ] Customer enquiry alert reaches you and the vendor (email) and you have a 24-hour follow-up routine
- [ ] Conversion events verified (§8), Meta pixel consent working (already live)
- [ ] Landing page copy checked: no claims about customer numbers, reviews or rankings we can't prove
- [ ] You approve the budget and creative

### Planner journey (reuse, don't rebuild)

The existing planner already does date, suburb, budget, services, matching, quote requests, the event board and booking confirmation through the current process (customer accepts a quote, vendor confirms; payment is direct to the vendor). The only new piece recommended is a **birthday entry point**: `/plan?type=birthday&src=bday_ws` (or a static `/kids-birthday-parties-western-sydney` landing page) that pre-selects event type "Birthday", suggests decorator, cakes, DJ and photographer, and explains that quotes are free and nothing is booked until both sides confirm. No new payment, escrow or booking features.

### Landing page recommendations

- Headline: "Plan your child's birthday party in Western Sydney". Sub: "Tell us the date, suburb and budget. Get quotes from local decorators, cake makers, DJs and photographers."
- One CTA: "Start planning" (to the pre-filled planner). No vendor CTA above the fold on this page.
- Show only real local vendors (no samples), each with suburb served and "Usually replies within X" only when measured.
- Trust: "Free to use. You only book when you accept a quote and the vendor confirms." No review counts until there are real reviews.

### Ad concepts (drafts for your approval; nothing published)

1. **"Party sorted in one place"**: a parent's checklist (balloons, cake, DJ, photos) ticking off on a phone; CTA Start planning.
2. **Local proof**: a real local decorator's setup (with their permission and credit) and "Local party vendors, quotes in one place".
3. **Time saver**: "Stop messaging 10 vendors on Instagram. Send one request, compare quotes."
Dark-mode video style as in `marketing/ad-engine`.

### Audiences

Parents 25–45 within 10–15 km of Parramatta, Blacktown, Penrith, Liverpool, Campbelltown; interests: children's parties, parenting, local mums groups. Exclude existing vendors and admins. Use Facebook groups only where the posting rules allow (see the FB groups memory rules).

### Budget scenarios (for decision; assumptions labelled)

| Scenario | Spend | Assumed CPC | Clicks | Assumed click → event 8% | Events | Assumed event → quote request 50% | Quote requests | Assumed request → booking 10–20% | Bookings |
|---|---|---|---|---|---|---|---|---|---|
| Test | $300 / 2 weeks | $1.00 | 300 | | 24 | | 12 | | 1–2 |
| Learn | $750 / 3 weeks | $1.00 | 750 | | 60 | | 30 | | 3–6 |
| Scale (only if Learn hits ≤ $150 per confirmed booking) | $2,000 / month | $1.10 | ~1,800 | | ~145 | | ~70 | | 7–14 |

All rates are assumptions to be replaced by measured ones after the Test. Kill criteria: no quote requests after $150, or vendor response rate below 70%.

---

## 8. Measuring marketplace success

Enquiries, accepted quotes and confirmed bookings are **different numbers and are never added together**.

| Metric | Source today | Status |
|---|---|---|
| Genuine approved and complete vendors | `verified_vendors.sql`, Admin → Beta Vendors (verified funnel) | Exists |
| Active vendors by category and geography | `category_coverage.sql`, Admin → Vendor acquisition → Category coverage | **New** (category); geography = `service_providers.city` / service radius: add to the report when the birthday campaign starts |
| Customer landing page visits | `page_views` (kind, source, campaign) | Exists; add a `kind` for the birthday landing page when built |
| Events created | `events`, `planner_events` | Exists |
| Vendor profiles viewed | `page_views` kind `vendor` | Exists |
| Quote requests sent | `quote_requests` | Exists |
| Vendor response rate, time to first response | `quote_requests` (status and quote timestamps vs `created_at`) | Data exists; **not reported yet**: add to Admin → Analytics (small query) |
| Quotes accepted | `quote_requests.status = 'accepted'` | Exists |
| Confirmed bookings | `bookings.status in ('confirmed','completed')` | Exists |
| Customer acquisition cost, cost per confirmed booking | Meta spend (read-only) ÷ Supabase events/bookings by `utm_campaign` | Method in `evntly-meta-verified-roi`; switch its denominator to bookings for the customer campaign |
| Reasons customers abandon | `planner_events` step drop-off + a one-question exit prompt on the event board | **Gap**: propose a single optional "What's stopping you?" choice on the event board (no new tracking vendor) |

---

## 9. Feature prioritisation (summary)

P0: release, staging/device blockers, onboarding and personal claim links, homepage CTAs, interested-vendor recovery.
P1: unified account, coverage, discovery/prepared listings, hide bundles, remove demo inventory.
P2: birthday campaign, birthday journey, booking conversion analytics.
Deferred: referrals, Google review imports, new bundle features, unnecessary redesigns, the AI phone agent.
