# Week 2: message approval queue in Admin (design, 7 Dec 2026)

Goal: every outreach draft waits in Admin for Sai's yes, one at a time, from his phone if need be. Sending stays manual (attended 10am session). Replaces markdown queue files and today.md as the place where approvals live.

## Reuse, don't duplicate

`vendor_recovery_queue` (migration 20261204090000) already has: business, category, channel, permission class and evidence, `messages[]` (up to 4), status, do-not-contact trigger, send and follow-up timestamps (follow-up ≥ 7 days enforced), stop stage. It's on prod and empty. Admin → Vendor Acquisition already lists it.

## Changes

1. **Migration (extend the table):**
   - `kind` gains `reply`, `claim_nudge` and `group_follow_up`.
   - Approval columns: `approval` (`awaiting` / `approved` / `rejected` / `edited_approved`), `approved_by`, `approved_at`, `approved_messages[]` (the exact text approved; editing re-approves), `reject_reason`, `gate` (PASS / WARN / FAIL / HELD + reasons), `gate_checked_at`.
   - Rule enforced in the database: `message_sent_at` can only be set when approval is approved and the gate isn't FAIL or HELD.
   - A narrow function **`agent_queue_draft(...)`** that agents call to add drafts. It can only insert rows as `awaiting`; it can't approve, send or touch other tables. DNC and dedupe apply. A narrow **`agent_queue_mark_sent(id, channel, at)`** for the attended session, accepted only for approved rows.
2. **Admin → Approvals** page (MFA): cards ordered closest-to-live first. Each card shows why this person, the exact text, the gate result, and Approve / Edit and approve / Reject (with a reason). HELD drafts are shown alone with a red band and no bulk approve. Approved items are grouped by channel for the session.
3. **Agents:**
   - The morning brief and the inbox check write drafts through `agent_queue_draft` instead of queue files. The brief runs `presend_check.py` and stores the result.
   - The 10am session reads approved rows, re-runs the gate on the exact approved text, sends, then calls `agent_queue_mark_sent`.
   - today.md becomes a pointer plus the summary.
4. **Tests:** PGlite for the approval rule, DNC, the agent functions' limits (no approving, no other tables) and admin/MFA access; unit tests for the card ordering.

## Open decision: who writes the drafts

- **A. The local scheduled tasks (morning brief + inbox check)**, as now. No new spend. They only run while the Claude app is open.
- **B. A server cron with the Anthropic API** (Vercel + pg_cron, hard monthly cap, about A$30–60). Always on. Needs an `ANTHROPIC_API_KEY` in Vercel and a port of the pre-send gate to TypeScript.

Recommendation: build the queue with A first (1–2 days), then add B once the queue has proved itself for a week.
