# Auto-release of milestone payments: design (Phase 4)

Status: **design only, switched off.** Nothing in production releases money
automatically. The decision logic exists as a pure function
(`src/lib/payments/auto-release.ts`) with tests. It is behind two locks: a
code constant `AUTO_RELEASE_AVAILABLE = false` and an `app_settings` flag
`payments_auto_release` that doesn't exist yet. No cron calls it.

Turning it on needs Sai's approval, the migration and cron below, and the
pre-launch checks at the end.

## Problem

A milestone payment is held by Evntly until the customer approves the work.
If the customer never responds, the vendor's money is stuck indefinitely,
even after a job that was done well. Today only an admin can unstick it.

## Rule

Day 0 is when the vendor marks the milestone complete (`submitted_at`).

| Day | What happens |
| --- | --- |
| 0 | Vendor marks the work complete. Customer is emailed: review it, approve or ask for changes. The email says the payment will be released automatically on day 7 unless they act. |
| 2 | Reminder to the customer, with the release date. |
| 5 | Final reminder: "Released to the vendor on {date} unless you approve, ask for changes or report a problem." |
| 7 | Released to the vendor, unless blocked (below). Both parties are emailed. |

Any of these stops the clock:

- **Customer asks for changes:** `work_status` becomes `rejected`. When the vendor resubmits, day 0 restarts.
- **Customer approves:** normal release, as today.
- **A dispute:** a milestone dispute (`work_status = 'disputed'`), an open or under-review booking dispute (`booking_disputes.status in ('open','under_review')`) on the booking, or a card chargeback.
- **A refund request:** proposed new column `payment_milestones.refund_requested_at`, set when the customer asks for a refund from the booking page. Admin clears it when resolved.
- **An admin hold:** proposed new column `payment_milestones.payout_hold_reason` (text, null when no hold). It's set and cleared from the admin payments page and audited like other admin actions.
- **Money not in a releasable state:** the payment hasn't been made, has been fully refunded, or a payout is already in progress or done.

Deposits are excluded. They already release when the vendor confirms the
booking.

## Why these timings

Seven days is long enough for a customer back from a weekend event to look,
and short enough that vendors aren't waiting weeks. Two reminders give two
chances to act. Both are configurable constants (`DAY_REMIND_1`,
`DAY_REMIND_2`, `DAY_RELEASE`), measured in elapsed hours from
`submitted_at` so time zones and daylight saving can't shift them.

## How it would run

A cron, `payments-auto-release`, would run hourly via pg_cron and pg_net,
the same pattern as `payments-reconcile`. On each run it:

1. Reads `AUTO_RELEASE_AVAILABLE` and the `payments_auto_release` setting.
   If either is off, it does nothing.
2. Lists submitted, paid, non-deposit milestones with `submitted_at` older
   than 2 days and no payout yet.
3. For each one, loads the blockers (open booking disputes, refund request,
   hold) and calls `autoReleaseAction(milestone, now)`.
4. For a **remind** decision: claims it by inserting a
   `payment_events(event = 'auto_release_reminder', detail.day)` row,
   guarded by a unique partial index on (milestone_id, event, day). This
   makes reminders exactly-once. Only the run that inserted the row sends
   the email.
5. For a **release** decision: atomically sets
   `work_status = 'approved', approved_at = now()` with a conditional
   `UPDATE ... WHERE work_status = 'submitted' AND submitted_at = <value read>`,
   so a customer acting at the same moment wins. It then logs
   `auto_approved` with the reason and calls the existing
   `releaseMilestone()`, which already claims the payout atomically and
   uses a per-claim idempotency key on the transfer.

The customer can still raise a problem after auto-release. That goes
through the normal dispute flow, and an admin can refund. Since Phase 3,
that refund takes the vendor's share back from their payout.

## Migration (when approved)

```sql
alter table public.payment_milestones
  add column refund_requested_at timestamptz,
  add column payout_hold_reason text check (payout_hold_reason is null or length(payout_hold_reason) <= 500);
create unique index payment_events_auto_release_once
  on public.payment_events (milestone_id, event, ((detail ->> 'day')))
  where event = 'auto_release_reminder';
-- claim_milestone_payout: also return nothing when payout_hold_reason is not null.
-- cron.schedule('payments-auto-release', '7 * * * *', <net.http_post to /api/cron/payments-auto-release>)
```

Rollback: `select cron.unschedule('payments-auto-release')`, then drop the
two columns and the index. Setting `payments_auto_release` to off stops it
immediately without a deploy.

## Customer-facing changes needed before launch

- The Terms must say payments are released automatically 7 days after the
  vendor marks work complete, unless the customer acts. This sits on the
  open legal checklist.
- The day-0 email, booking page and pay sheet must state the date.
- A "Request a refund" action on the booking page sets
  `refund_requested_at`.

## Risks

| Risk | Mitigation |
| --- | --- |
| Customer away, money released for bad work | Two reminders. The dispute route stays open after release, and refunds take the vendor's share back. |
| Duplicate reminder emails | Exactly-once claim row with a unique index. |
| Release while the customer is disputing | Dispute and hold checks run in the same run as the release. The conditional approve loses to any customer action that changed `work_status`. A booking dispute opened between the check and the release is a small window: the admin can refund. |
| Vendor balance can't cover a later reversal | Already handled honestly by refunds (Phase 2): nothing is refunded and the admin is told why. |
| Flag switched on by mistake | Two locks (code constant and setting). The admin switch would be audited like the payments switch. |

## Pre-launch checks

1. Sai approves the rule and the Terms change.
2. Apply the migration on staging. Run the cron with test-mode Stripe and
   accelerated timings (minutes instead of days) through:
   - remind, remind, release;
   - customer acts on day 3;
   - dispute on day 6;
   - admin hold;
   - a refund request.
3. Flip `AUTO_RELEASE_AVAILABLE` in a reviewed PR. Turn the setting on for
   a pilot (`payments_auto_release = 'pilot'` for chosen vendors) before
   everyone.
