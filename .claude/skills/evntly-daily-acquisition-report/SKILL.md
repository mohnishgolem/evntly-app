---
name: evntly-daily-acquisition-report
description: Evntly's daily vendor acquisition report — verified registrations and completed listings vs the daily target, conversion by channel, the prioritised queue, stuck vendors and everything waiting for Sai's approval. Use for the 9am report, "where are we today", or to refresh the Acquisition Desk.
---

# Evntly daily acquisition report

Read-only except for writing the local report and refreshing the Desk snapshot.

## Build

1. Truth: `evntly-acquisition-truth/sql/verified_vendors.sql` and `daily_by_source.sql`.
2. Targets (strategy of 1 Dec 2026, `docs/strategy/2026-12-01-marketplace-first.md`):
   - **Primary: 40–50 genuine live vendors** (approved + complete, real
     businesses), about 3–5 per category. Show live / 40, and the category
     table from `evntly-acquisition-truth/sql/category_coverage.sql`
     (same rules as Admin → Vendor acquisition → Category coverage): live
     per category vs target, categories still under 3, and the top 3
     categories to work on today.
   - Sign-ups and verified registrations are shown as funnel steps, not as
     the goal. The old "200 by 30 Nov" target is retired; the Founding Vendor
     programme's 200 places are a separate programme and are not a target.
   - Marketplace proof (once customer acquisition starts): events created,
     quote requests, vendor response rate and time to first response,
     accepted quotes, confirmed bookings. Never add these together or call an
     enquiry a booking.
   - Daily activity targets that drive them (agreed caps): 15 IG first DMs,
     up to 20 emails, all stuck vendors nudged once, applications reviewed same day.
3. Conversion by channel (last 7 / 30 days): first messages sent (queue logs),
   replies, verified registrations, completed — per channel
   (instagram_dm, direct_outreach email/fb, waitlist, meta_ads, instagram_bio, direct/unattributed).
4. Queue: top 15 from `evntly-pipeline-tracker/sql/priority_queue.sql`.
5. Stuck vendors: `incomplete_listings.sql` grouped by stage.
6. Waiting for Sai: drafts `awaiting_approval` (queue files + Desk), applications
   to review, follow-ups due (`next_follow_up_at <= now()`), replies unanswered.

## Output

- `outreach/reports/YYYY-MM-DD.md`, opening with Sai's six points:
  first messages sent, replies, verified accounts, completed listings, stuck
  vendors, next action.
- Refresh the Acquisition Desk data file (`outreach/acquisition-desk/data.js`)
  with counts and business names only (no emails/phones) and republish the
  artifact at the same URL.

## Rules

- Every number traceable to a query or a log line; label estimates as estimates.
- Don't read Sai's personal Messenger. Don't send anything.
