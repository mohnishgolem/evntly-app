# Minimum listing quality: proposal for Sai's approval (1 Dec 2026)

**Status: proposal only. Nothing implemented.** The current gate (`listing_completion_gate`, 18 Nov) requires 3 photos and 1 active package before approval.

## What production shows (read-only, 30 Nov; test accounts excluded)

| | Count |
|---|---|
| Genuine listings | 18 |
| Pricing model | **quote 8** · hourly 5 · from 4 · fixed 1 |
| Photos: 0 / 1–2 / 3+ | **4 / 0 / 14** |
| Packages: 0 / 1+ | 5 / 13 |
| Missing photos and package / package only / photos only | 4 / 1 / 0 |
| **Quote-priced listings with no package** | **4 of the 5 without a package** |
| Median time from listing to first photo / first package | 34 h / 22 h |
| Genuine enquiries, last 30 days | 0 (no data yet on whether richer listings convert better) |

**Conclusions**

1. **The package rule mainly blocks quote-based businesses.** 44% of vendors price by quote (DJs, decorators, planners, florists). A "package" with a price is the wrong shape for them, so they either stall or invent one.
2. **The 3-photo number isn't the blocker; starting is.** No listing is stuck at 1–2 photos: vendors add none or 3+. Lowering the minimum to 1 wouldn't unblock anyone and would make listings thinner. What helps is removing the effort: the "send us your photos and we'll add them" setup request.
3. Both steps take about a day (22–34 h), so vendors do come back. Shortening that wait is a matter of nudges and help, not a lower bar.

## Proposed minimum to be APPROVED (published)

**Required for every vendor (unchanged, safety and trust):**
- ownership verified (#109), for claimed prepared listings;
- valid ABN and the current Vendor Service Agreement (B4's paperwork gate);
- category, business name, base suburb/service area, at least one event type, a pricing model;
- description of at least 80 characters, in their own words or approved by them;
- **3 photos of their own work.** Unchanged. The only addition is that "send us your photos" is offered on the finish page at the moment they're stuck (it exists today as a setup request).

**Changed: the "1 active package" rule becomes "one way to understand the price", by pricing model:**

| Pricing model | Required instead of a package |
|---|---|
| Fixed / from / hourly | 1 active package (as today) **or** the price they already gave in the builder plus what's included (3+ inclusions) |
| **Quote** | A **quote profile**: (a) 3+ services they offer, ticked from the category's list or their own; (b) how quoting works, i.e. what they need to know (date, guests, venue) and a reply time (e.g. "within 24 hours"); (c) *optional* "typical range", e.g. "most weddings $1,500–$3,000". **Never filled in by us.** |

**Not required for approval (they raise ranking instead):** packages beyond the minimum, extra service areas, more than 3 photos, videos, reviews, a website or Instagram. A visible "listing strength" checklist on the dashboard nudges these.

## How it would be enforced
- One database function `listing_ready(provider_id)` replaces `listing_completion()`. It's used by the approval trigger, the finish-page checklist and the reminders, so all three agree.
- Quote profile: 3 nullable columns on `service_providers` (`quote_services text[]`, `quote_needs text`, `quote_reply_hours int`), plus the optional range.
- A feature flag, so the old gate stays in force until the migration is applied and checked. Rollback restores the 3-photos + 1-package function.
- A test matrix: every pricing model × with and without package × with and without quote profile.

## Decisions for Sai
1. Approve "1 package **or** quote profile" for quote-priced vendors?
2. Keep 3 photos (recommended), or lower it to 1? The data says lowering wouldn't unblock anyone.
3. Is the optional "typical range" shown publicly? It's the vendor's own number, never ours.
4. Should the four approved listings that are currently incomplete (approved before 18 Nov) get 14 days to meet the new minimum, and then be hidden from search until they do (not deleted)?
