# Vendor acquisition system: audit and design (7 Dec 2026)

Brief: one persistent system whose KPI is **approved live listings** (approved + ≥3 photos + ≥1 active package + genuine). Five coordinated agents, built on what already exists. No outbound campaign switches on without Sai's approval.

Status: **audit done, nothing built or changed yet.** Sai's decisions (7 Dec) are in section 6.

## 1. Where the funnel really is (prod, read-only, 7 Dec)

| Category | Live | Approved, incomplete | Interested | Contacted | Researched | Status |
|---|---|---|---|---|---|---|
| Photographer | 8 | 2 | 27 | 25 | 41 | full |
| Videographer | 3 | 0 | 4 | 12 | 14 | covered |
| DJ | 2 | 2 | 4 | 6 | 41 | gap |
| MC | 1 | 0 | 2 | 7 | 6 | gap |
| Makeup artist | 1 | 0 | 2 | 8 | 18 | gap (1 draft) |
| Cakes/desserts | 1 | 0 | 0 | 8 | 23 | gap |
| Decorator | 1 | 0 | 4 | 23 | 22 | gap |
| Event planner | 0 | 1 | 4 | 3 | 6 | gap (1 draft) |
| Florist | 0 | 0 | 3 | 12 | 16 | gap |
| Celebrant | 0 | 0 | 1 | 3 | 14 | gap |
| Caterer | 0 | 1 | 0 | 3 | 9 | gap |
| **Total** | **17** | **6** | **51** | | | goal 40–50 |

**The bottleneck isn't finding vendors.** 51 people have said they're interested, 6 are approved but missing photos or a package, and only 11 of the 51 interested ever registered (22%). Excluding photographers (full), that's still **24 interested vendors in gap categories** plus 4 approved-incomplete. Converting them is worth more than any new lead. Discovery matters only for celebrants, florists, caterers and cakes, where the interested pool is thin.

Quote requests: 0 in the last 30 days. That's a customer-side problem (evntly-customer-acquisition), but vendors will ask, so the agents must never claim demand.

## 2. The five agents mapped onto existing code

| Agent | Already built (reuse) | Gap to build |
|---|---|---|
| **1. Vendor Hunter** | `src/lib/acquisition/discovery/*`: engine, robots.txt, rate limits, daily cap 100, qualifier score A/B/C, gap-category × region query plan, dedupe (`match.ts`), OSM + CSV sources, consent basis. Skills: lead-finder, competitor-scan. | Turn on the Brave adapter (key needed, about A$5/mo) and ABN Lookup (free GUID). Run it as a cron job **only for thin categories** (celebrant, florist, caterer, cakes). |
| **2. Sales Representative** | `discovery/invitation.ts`, `writer.ts` (LLM drafts), outreach-drafter skill v2, `presend_check.py` gate with DNC, objection and category playbooks. | Drafts land in a **DB approval queue** that Admin can see, replacing markdown files that need a laptop. Sai approves one at a time in Admin. Sending stays manual (IG/FB by hand; email from the Evntly address). |
| **3. Phone Representative** | `origin/feat/ai-phone-agent` (PR #101, closed): Retell + Twilio AU, signed tools, consent and DNCR checks, legal hours, no recording, permanent suppression, cost logging, 12/12 live simulations. | Rebase onto main and restrict it to **inbound and consented callbacks only** (vendor asked for a call). Needs Retell + Twilio accounts, an AU number and the privacy-policy line. **This reverses your 25 Nov decision, so it's off unless you say yes.** |
| **4. Onboarding Specialist** | Claim-first: `vendor_listing_drafts`, `prepare_assisted_draft`, claim links + ownership code, `claim-flow.ts`, `listing-reminders` cron (24h/72h), `recovery.ts`, Admin → Vendor drafts and Setup requests. | A **"yes → draft" step**: when a vendor says yes and gives permission, the agent pre-fills a draft from their *own* public site/IG (marked "from your website, please check") and Sai sends the claim link. Plus a daily **recovery list** for the 6 approved-incomplete vendors and any stalled claims. |
| **5. Sales Manager** | `acquisition-report` cron, `verified-funnel.ts`, `report.ts`, `test-accounts.ts`, acquisition-truth SQL, Admin → Vendor acquisition, 8:30 morning brief. | A **daily funnel snapshot table** (stage counts per category per day) and one dashboard page with: stage conversion, the day's biggest drop, per-agent output vs live listings, spend vs A$300. |

Inbound (ManyChat) sits in front of agents 2 and 4: it answers people who message *us* first.

## 3. Persistent infrastructure

Today the daily work runs as **local scheduled tasks**, so it stops when the Claude app is closed. Recommendation:

- **Server-side, always on:** pg_cron → `/api/cron/*` on Vercel, the same pattern as `acquisition-report`, `listing-reminders` and `quote-followups`. New routes: `acquisition-hunter` (daily, thin categories only), `acquisition-drafts` (daily: drafts for replies owed, interested and recovery, into the approval queue), `acquisition-snapshot` (nightly funnel snapshot). Claude calls go through the Anthropic API with a hard monthly spend cap in `app_settings`.
- **Keep local tasks only for attended work:** the 10am send session (needs Chrome and Sai) stays local. The 8:30 brief becomes a server cron that writes the brief into Admin.
- **n8n: not needed.** pg_cron + Vercel already gives scheduling, retries and logs, with no extra system to secure. Revisit only if non-engineers need to edit workflows.

## 4. Compliance design (applies to every agent)

- **No automated outbound.** Agents draft; Sai approves each message; Sai sends. Campaign flags stay off until you approve them by name.
- **Consent kept in two separate places:** contact basis (`consent_basis`: published business address, or they messaged us) and *permission to prepare a listing* (the owner's recorded yes: quote, channel, time). No draft is prepared without the second.
- **Never publish without authorisation.** Drafts stay private until the owner claims, reviews and submits. Admin approval is still required.
- **No invented facts:** pre-filled fields come only from the vendor's own site/IG and are labelled for them to check. No booking guarantees or demand numbers (the gate blocks them).
- **One ledger, no duplicates:** every contact logs to `vendor_prospect_events`. The gate checks DNC plus "contacted in the last 7 days on any channel". A reply on one channel stops the others.
- **Opt-outs:** "stop/no/not interested" → `do_not_contact` immediately and permanently (phone suppression rows are immutable on the Retell branch).
- **Spam Act / ACMA:** commercial emails identify Evntly (ABN), include an unsubscribe and go only to conspicuously published business addresses. **Phone:** DNCR wash under 30 days *and* express consent, legal hours, no recording. **Meta:** ManyChat only replies inside the 24-hour window to people who messaged us; no cold DMs through automation.
- **Data:** vendor contact details stay in the DB (RLS, admin-only), never in repo files or chat. API keys stay in Vercel env.

## 5. Monthly cost vs the A$300 budget

| Item | A$/month | Notes |
|---|---|---|
| Anthropic API (drafting, qualifying, brief) | 30–60 | hard cap set in app_settings |
| Brave Search API | ~5 | Hunter, thin categories only |
| ABN Lookup | 0 | free GUID |
| ManyChat Pro (2,500 active contacts) | ~45–60 | US$29 annual / US$39 monthly ([pricing](https://manychat.com/pricing)) |
| Retell + Twilio AU mobile number | ~13 + ~15 calls | only if you approve the phone agent (pilot cap A$50) |
| n8n | 0 | not recommended (Starter would be about €20–24/mo ([pricing](https://n8n.io/pricing))) |
| Vercel / Supabase | 0 extra | existing plans |
| **Total** | **~A$95–155** | leaves A$145+ headroom |

## 6. Decisions (Sai, 7 Dec 2026)

- Photographers: **stay closed**; only finish the 2 approved-incomplete.
- Phone: **calls stay manual**; Retell stays parked.
- ManyChat: **not yet**; revisit when inbound DMs pick up.
- Infrastructure: **yes, server crons** (Vercel + pg_cron + capped Anthropic API key); the 10am send session stays local.

Original questions:


1. **Photographers:** the brief lists them as a priority, but they're full (8 live). Proposal: keep them closed except the 2 approved-incomplete.
2. **Phone agent (Retell):** revive it for consented callbacks only, or keep calls manual as you decided on 25 Nov?
3. **ManyChat:** OK to open a Pro account (about A$45–60/mo) and connect Evntly's Instagram and Facebook Page for inbound only?
4. **Infrastructure:** move the daily work to server crons (Vercel + pg_cron + Anthropic API key with a spend cap)? This needs a branch, a migration on staging then prod, and your push.

## 7. Build plan (after your answers)

1. **Week 1: convert who we already have.** Recovery list for the 6 approved-incomplete and the "yes → draft" flow for the 24 interested in gap categories. Measure: live listings, not messages.
2. **Week 1: Sales Manager.** Snapshot table + dashboard page + server-side morning brief.
3. **Week 2: Sales Rep queue in Admin** (DB approval queue, gate server-side).
4. **Week 3: Hunter cron** for thin categories (celebrant, florist, caterer, cakes).

Deferred: ManyChat inbound, Retell callbacks.

Each step: engineer agent in a worktree, QA/security review, staging migration, then Sai pushes. Test first with the existing interested vendors before any new acquisition.
