# Payments programme report (Phases 1–4), 8 Dec 2026

## What shipped

| Phase | PR | State | Migration |
| --- | --- | --- | --- |
| 1 Reliability | #134 | Merged, live | `20261216090000_payment_reliability`, on staging and prod |
| 2 Customer and vendor experience | #135 | Merged, live | none |
| 3 Admin controls | #136 | Merged, live | `20261217090000_partial_refunds`, on staging and prod |
| 4 Auto-release (design only) | branch `feat/payments-phase4-auto-release-design` | Not merged, switched off | none (proposed in the design) |

Earlier fixes this programme builds on: #131 (plan rounding), #132 (payout
setup retry key) and #133 (refund on paid payments).

## Test results

- The full unit suite: **1,493 passed, 7 skipped, 0 failed** (Phase 4 branch).
  `tsc` and eslint are clean on every phase, and CI passed on #134, #135 and #136.
- Each migration was applied in a rolled-back transaction on the local QA
  database, then on staging, then on prod, and verified each time:
  - **columns:** the new columns exist;
  - **RLS:** RLS is on the new table;
  - **access:** neither anonymous nor signed-in users can read the table or
    run the function;
  - **crons:** both scheduled jobs exist;
  - **backfill:** past payments were filled in correctly.
- Production checks after the deploys:
  - **reconcile cron:** 8 of 8 `payments-reconcile` runs succeeded, the
    route is authenticated, and it returned `webhook_missing: 0`;
  - **webhook rejections:** 0 stored (my 2 unsigned test requests were
    deleted);
  - **webhook errors:** 0 events with processing errors;
  - **runtime errors:** none on the three new deployments.
- The live $1 test before Phase 1 passed: pay, release, reversal and refund,
  with all four webhooks processed.

### Required scenarios

| Scenario | Covered by | Evidence |
| --- | --- | --- |
| Webhook down during payment | Unit | Browser confirmation records it and sends the vendor email and receipt |
| Browser closed after payment | Unit, plus the prod cron running | The sweep records it with `confirmed_via = reconcile` |
| Webhook and browser at the same time | Unit (conditional claim) | The loser sends no emails and makes no transfer. **Not run against real Postgres concurrency.** |
| Duplicate payment attempts | Unit | Same intent: no-op. A different intent on a paid milestone: rejected and alerted. |
| Delayed and out-of-order events | Unit | `processing` state; async succeeded and failed; a failure after payment is ignored |
| Wrong ownership or amount | Unit | The wrong customer, amount, currency, plan, session or intent is rejected |
| Full and partial refunds, before and after release | Unit | Exact reversal amounts; partial refunds sum to a full one; a partly refunded payment releases correctly |
| Insufficient vendor balance on reversal | Unit | Nothing is refunded, with an honest error and an alert; a retry never takes the payout back twice |
| Disputes and payout failures | Unit | Grouped in admin "Needs attention"; chargebacks found by reconciliation |
| Mobile | **Not tested** | No screens were checked in a browser this programme |
| Email delivery | Unit (notify calls and content) | **Real delivery not checked**: no inbox test on the new emails |

## Unresolved risks

1. **Live Connect webhook isn't delivering `account.updated`.** The last one
   arrived on 29 Oct, from the sandbox; none since live payments started on
   7 Dec. Vendor payout status only updates when the vendor opens the
   payouts page. So the Phase 2 "you can now pay" email and the automatic
   release of waiting payments may not fire for a vendor who finishes setup
   and never returns. **Fix:** a manual Stripe config change (below).
2. **New code paths haven't run against Stripe sandbox end to end:**
   - browser confirmation;
   - the reconcile sweep confirming a real session;
   - partial refunds and reversals;
   - reconciliation.

   They're unit-tested against a real Stripe client with faked network
   calls only.
3. **Screens not checked visually or on mobile:**
   - pay sheet states;
   - payout setup prompt;
   - default plan editor;
   - payout timing lines;
   - admin refund form;
   - reconciliation panel;
   - audit list.
4. **The webhook/browser race isn't tested on real Postgres.** It relies on
   a single conditional `UPDATE`, which Postgres serialises row by row, but
   there's no concurrency test.
5. **Payout dates are estimates** (2–4 business days), not read from each
   vendor's Stripe payout schedule, and public holidays aren't counted.
6. **Dashboard refunds after payout aren't reversed automatically.** An
   admin gets an alert and must reverse the payout by hand.
7. **The legal checklist is still open:** Terms covering held funds,
   refunds, and auto-release before Phase 4.

## Rollback

- **Code:** redeploy the previous production deployment.
  - Before Phase 3: `dpl_67EoJXUGWcEQ61Wtq7A9HmfHfJMf`.
  - Before Phase 2: `dpl_F7J2732CDTHfThkCiQPrSAYUY9LH`.
  - Before Phase 1: `dpl_Ft2iZbK4Ra1N5BucjiqoP2S6ATaL`.

  Or revert the merge commit.
- **Database:** both migrations only add things, and older code ignores the
  additions, so a code rollback doesn't need a database rollback. The
  rollback SQL is in each migration's header. To stop the sweep alone:
  `select cron.unschedule('payments-reconcile');`.
- **Emergency stop:** Admin → Payments → "Switch online payments off".

## Manual Stripe changes needed (not made: they're live settings)

1. **Connect webhook (live).** In the live Dashboard, go to Developers →
   Webhooks. Make sure there's an endpoint for **events on connected
   accounts** pointing at `https://evntly-tau.vercel.app/api/stripe/webhook`
   with `account.updated` selected. Its signing secret must equal the
   production `STRIPE_CONNECT_WEBHOOK_SECRET`. Then click **Send test
   event** and check it appears as processed (status "healthy" on Admin →
   Payments).
2. **Platform endpoint events.** Confirm these are selected:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `charge.dispute.created`
   - `transfer.created`
   - `transfer.reversed`

   You added the three missing ones on 7 Dec; this is a check, not a change.
3. **Optional:** set the Express accounts' payout schedule explicitly
   (daily, 2-day delay) so the payout estimates are guaranteed rather than
   defaults.

## GO / NO-GO

**GO (conditional) for running live payments on Phases 1–3. NO-GO for
auto-release.**

Conditions, in order:

1. Fix the live Connect webhook (manual change 1).
2. Run the sandbox end-to-end test on staging. Cover:
   - pay with the browser open;
   - pay and close the tab (wait for the sweep);
   - a partial refund before release;
   - a partial refund after release;
   - "Check against Stripe".
3. Check the booking and admin screens on a phone.

Auto-release stays off until Sai approves the rule and the Terms, and
the pre-launch checks in `auto-release-design.md` pass.

## Scores (out of 10)

| Area | Score | Evidence for | Held back by |
| --- | --- | --- | --- |
| Payment reliability | **8** | One verified confirmation path for webhook, browser and sweep; atomic claim; sweep live with 8/8 runs ok; 0 rejections and 0 processing errors in prod; live $1 test passed | Connect `account.updated` not arriving live; new paths not run end to end in the sandbox; no real-Postgres race test |
| Customer experience | **7** | Receipt with reference and card receipt; honest processing, failed and open states; no dead-end messages; refund emails say partial or full | Screens and mobile not checked; no self-serve refund request; real email delivery not checked |
| Vendor experience | **7** | Payout setup required before payable plans (listings untouched); deposit plus final payment by default; release rule and bank estimate on every payment; told about refunds and exactly what was taken back | Estimates are generic; the "can pay now" email depends on the broken Connect webhook; screens not checked |
| Security | **8** | Signatures checked on two secrets; refusals logged without secrets or payloads; server-side checks of customer, plan, session, amount, currency and PaymentIntent; RLS on, client access revoked on new tables and functions; admin actions need MFA; cron secret compared in constant time | No independent QA/security review run on these PRs; reconciliation runs as the service role (admin-gated, rate-limited) |
| Admin controls | **7** | Partial refunds with exact commission and reversal maths; actions on booking pages; Stripe reconciliation; grouped exceptions; audit trail with admin, reason and before/after | Reconciliation is manual, not scheduled; no "resolve: refund" shortcut for disputes; screens not checked; dashboard refunds after payout need a manual reversal |
