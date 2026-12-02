## Listing `submitted_at` (follow-up to #111)

Approved by Sai on 2 Dec 2026 as a separate PR. It merges **after** #111.

**Why:** the daily conversion report (`docs/vendor-acquisition/daily-conversion.sql`) can't measure real interest-to-submitted times. Today it uses `updated_at` as an upper bound.

**What:**
- one column, `service_providers.submitted_at`;
- stamped by a `BEFORE UPDATE` trigger when the status moves into `pending_review`;
- otherwise kept, so owners can't write it, and it can't be set on insert;
- no backfill;
- rollback in `supabase/rollbacks/20261209090000_listing_submitted_at.down.sql`.

**Tested** on the local QA database, in a transaction that was rolled back:
- an owner's write is ignored;
- submission stamps it;
- later edits keep it;
- the rollback removes it.

Unit tests pin the guard.

**Release:**
1. Apply the migration (no app change needed).
2. Then switch the report's time-to-submit to `coalesce(submitted_at, updated_at)`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
