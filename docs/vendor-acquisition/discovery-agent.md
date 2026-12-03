# Vendor discovery and acquisition agent (3 Dec 2026)

Builds on what is already live, not a second CRM:

| Piece | Where | Status |
|---|---|---|
| Discovery engine (candidates → research previews with evidence, robots.txt, 2 s/host, 3 pages/site, dedupe, daily cap 100, spend cap) | `src/lib/acquisition/discovery/*`, migration `20261204090000_vendor_discovery` | live since #111 |
| Admin workspace (run, review, confirm permission, one-click claim link) | Admin → Vendor acquisition, `src/lib/actions/admin-discovery.ts` | live |
| Prospect CRM, stages, do-not-contact | `vendor_prospects`, `vendor_prospect_events` | live |
| Private draft + claim link (CLAIM_FIRST=pilot) | `vendor_listing_drafts`, `prepare_assisted_draft` | live (pilot flag on 3 Dec) |
| **100-point qualifier, A/B/C** | `src/lib/acquisition/discovery/qualify.ts` | **new** |
| **Daily query plan (gap categories × rotating Sydney regions)** | `src/lib/acquisition/discovery/query-plan.ts` | **new** |
| **Pilot runner (verify → dedupe → score → review CSV)** | `scripts/discovery/pilot-50.run.ts` | **new** |
| **Funnel and cost by discovery source** | `scripts/discovery/acquisition-by-source.sql` | **new** |

## Score (out of 100)

| Part | Points | Rule |
|---|---|---|
| Sydney coverage | 25 | stated + names regions/suburbs 25 · stated "Sydney" 20 · implied 12 · none/outside 0 |
| Recent activity | 25 | dated ≤ 90 days 25 · ≤ 12 months 18 · this year, no month 10 · footer © this year only 8 · © last year 4 · older 0 |
| Category demand | 20 | live listings in the category: 0 → 20, 1 → 14, 2 → 10, 3–4 → 5, 5+ → 0 |
| Legitimacy | 15 | ABN on site passing checksum 5 · own website 3 · official social 2 · business contact route 2 · prices published 3 · minus 2 per stale/placeholder flag (max −4) |
| Suitability | 15 | birthdays/kids 6 · other private events (engagement, baby shower, naming, vow renewal, cultural, corporate) 2 each, max 4 · mobile/home-based 3 · contactable 2 |

A ≥ 75, B 55–74, C < 55. X = dropped (closing, placeholder site, unreadable, outside Sydney). A score ranks research; it is never permission to contact.

## Daily loop

1. **Plan** (`dailyQueryPlan`): 20 queries, most-needed categories first, regions rotate so all 12 are covered every 12 days. Photographers (9 live) are excluded.
2. **Discover** (≤ 100 candidates): Brave Search API adapter when `BRAVE_SEARCH_API_KEY` is set, otherwise the lead-finder agent's web search with directories blocked, plus OSM Overpass (free). Competitor marketplaces give names only (evntly-competitor-scan).
3. **Pre-dedupe** against the read-only production snapshot (listings, drafts, waitlist, accounts, prospects incl. do-not-contact) and every `outreach/` file. In the pilot this removed 22 of 81 before any site was read.
4. **Verify** on the business's own site (≤ 3 pages, robots.txt): coverage, services, events, ABN, latest dated activity, official socials, which contact routes exist (never the addresses).
5. **Dedupe again with the engine's matcher** (domain, Instagram, ABN, name, person, fuzzy name). In the pilot this caught 3 more that a domain check missed (Instagram and name matches).
6. **Score**, keep the best 20 with `outreachAllowed`.
7. **Review**: Sai approves the list → import via Admin → Beta Vendors → Import CSV (`admin_import_prospects`, dedupes again, audit-logs) with notes tag `[discovery:<source> YYYY-MM-DD]` so the source report attributes them.
8. **Outreach** drafts via evntly-outreach-drafter into the approval queue. Nothing sends automatically.
9. **Yes → claim link**: record the quoted yes in the workspace, confirm, get the private draft + claim link. Unclaimed drafts are never public; no vendor photos are copied (the vendor uploads their own).
10. **Report**: `acquisition-by-source.sql` (prospects → contacted → interested → registered → submitted → approved, A$ per approved vendor) feeds the 09:13 daily report.

## Tools evaluated (A$30 pilot cap, no subscriptions without approval)

| Tool | Verdict | Why |
|---|---|---|
| Google Maps scraping (incl. Apify Google Maps actors) | **No** | Against Google Maps Platform terms. |
| Google Places API | Not now | Licensed and permitted, but paid per request with a billing account, and its terms limit storing Places content (beyond place IDs) in our own CRM. Needs your approval. |
| Apify (generic crawlers) | Not needed | The engine's PoliteFetcher already crawls own sites within robots.txt. Paid account. |
| Firecrawl | Later, maybe | Useful only for JS-heavy sites the fetcher can't read (2 of 59 failed: a 403 and a 503). Paid account, needs approval. |
| Licensed AU business lists (bought lists) | **No** | Bought or harvested lists are banned by the lead-finder rules, and the Spam Act prohibits using harvested-address lists. |
| **Brave Search API** | **Recommended next** | Adapter already built (`searchAdapterFromEnv`). US$5 per 1,000 queries with US$5 monthly credit; 20/day ≈ 600/month ≈ US$3, so likely A$0 cash. Needs you to create the account. |
| **ABN Lookup (ABR web services)** | **Recommended next** | Free GUID; adapter already built. The pilot could only checksum ABNs printed on sites (3 of 50); ABR gives active status, entity name and state for all. |
| OpenStreetMap Overpass | Keep | Free, ODbL. Already in the engine; this session's sandbox couldn't reach it. |

## Compliance

- Spam Act 2003: every commercial electronic message needs consent (express, or inferred from a conspicuously published business address with no "no marketing" notice and a message relevant to the role), sender identification and an unsubscribe. The pilot records **which** routes exist, not addresses. A site asking not to be marketed to sets `outreachAllowed = false`.
- Do Not Call Register / telemarketing: no calls are made by the agent (Sai calls vendors himself).
- Nothing sends, calls, publishes or imports without Sai's approval.
