# Payments final QA: GO/NO-GO report, 8 Dec 2026

Branch `fix/payments-qa` (from `a700fc4`, the commit now live in production).
Three commits, no migration, no production change, no live charge.

## Verdict (updated 8 Dec, after release)

- **GO.** `fix/payments-qa` merged as #139 (`4f73e67`) and is live in
  production. CI passed, and there were no runtime errors after the deploy.
- **Live Connect webhook: fixed** (section 9). Stripe delivered a real
  `account.updated` with 200, and production processed it.
- **Real email check: done** (section 9). Every email from the live $1 test
  shows Delivered in Resend. Two Phase 2 emails have not been sent for real
  yet.
- **Still open:** the physical phone test (section 7C).
- **Auto-release: NO-GO.** It stays fully off. It is verified disabled in
  section 4.

## Scores (evidence-based)

| Area | Before QA | Now | Why not higher |
| --- | --- | --- | --- |
| Reliability | 7 | **9** | An email is not re-sent if the server crashes between recording and sending (low; the payment itself is safe) |
| Security | 8 | **9** | Low findings left open (section 5) |
| Customer experience | 8 | **9** | The new receipt email has not been sent for real yet; no physical phone test |
| Vendor experience | 7 | **8.5** | The vendor refund notice has not been sent for real yet |
| Admin controls | 8 | **9** | On a phone, the Refund buttons sit in a sideways-scrolling table; the list loads 200 rows |

## 1. Bugs found and fixed (verified)

| # | Bug | Severity | Proof before | Fix | Proof after |
| --- | --- | --- | --- | --- | --- |
| 1 | Two refunds at the same moment both reached Stripe | **High** | Real Postgres test: Stripe refunded $400 while Evntly recorded $200 | `80dd1a9`: claim the refund in the DB (conditional update) before calling Stripe; release the claim if Stripe fails | Same test plus sandbox test 5: Stripe refunds once; second caller gets "This payment changed a moment ago" |
| 2 | Crash after a payment was recorded but before the transfer: payout never happened | High | Real Postgres: milestone stayed `not_started` forever | `80dd1a9`: the 5-minute reconcile cron now finishes payouts that were already authorised (approved, or a deposit on a confirmed booking) after 15 minutes | pg test 3; sandbox test 2 ($65.10 released by the sweep) |
| 3 | Crash between "processing" and Stripe's answer: payout stuck | Medium | Code path had no recovery | `80dd1a9`: the sweep checks Stripe for the transfer; if found it records it, if not it marks the payout failed so Admin can retry | pg test 4: one reconciled, one failed, then a concurrent retry paid exactly once |
| 4 | Partly refunded payments showed as unpaid to customer, vendor and admin | Medium | New unit tests failed on `a700fc4` | `82dd550`: `partially_refunded` counts as paid; the held total is the amount minus refunds | 3 new tests pass |
| 5 | Two migrations shared version `20261217090000` | Medium (fresh builds break; prod and staging unaffected because they record apply-time versions) | Repo listing | `82dd550`: agent grant renamed to `20261217090100` | — |
| 6 | Admin "commission earned" counted refunded money | Low | $54.25 shown, should be $52.15 | `b7d0f76` | Screen re-checked |

## 2. Tests actually performed

Environment: local Supabase (`evntly-qa`, real Postgres 15), local app on
:3107, **Stripe sandbox** (sk_test) via `stripe listen`.

> The remote staging app was **not** used: no staging app keys exist on
> this machine. Everything below ran locally against the sandbox.

### Automated

- **Unit suite:** 1,493 passed plus the new tests; `tsc` and eslint are clean.
- **`tests/unit/payments-race.pg.test.ts`:** real Postgres. 4 tests, passed
  3 runs out of 3.
  - 12 concurrent confirmations produce 1 recording, 1 transfer and 3 emails.
  - Concurrent refunds.
  - An unstarted payout is recovered.
  - A stuck processing payout is resolved.
- **`tests/unit/payments-sandbox.e2e.test.ts`:** real Stripe sandbox. 6 out
  of 6 passed.
  - A partial refund before payout.
  - A sweep release.
  - A partial refund after payout ($93 reversal).
  - A refund of the rest, which fully reverses the payout.
  - A concurrent refund, which Stripe refunds once.
  - `reconcileWithStripe` finds 0 mismatches.

### In the browser (sandbox cards)

| Scenario | Result |
| --- | --- |
| Deposit paid, browser open | PASS: funded via the browser, the webhook arrived, 1 transfer of $279 (both `payout_sent` and `payout_reconciled` events appear; this is cosmetic and there is still one transfer) |
| Browser closed right after paying | PASS: the webhook recorded it (`confirmed_via: webhook`) |
| Webhook down **and** browser closed | PASS: the cron recovered it (`recovered: 1`); the second run was a no-op; no auth or a wrong secret gave 401 |
| Webhook missing for 15 minutes or more | PASS: the admin alert fired |
| Declined card (`4000 0000 0000 0002`) | PASS: "Your card has been declined. You haven't been charged — try again or use another card." The milestone stays `unfunded` with only a `checkout_started` event (`desktop-card-declined.jpg`) |
| Admin partial refund of $10 | PASS: refunded and written to the audit log |
| Check against Stripe (in sync) | PASS: 7 of 7 matched (`desktop-reconcile-match.jpg`) |
| Check against Stripe after a $5 refund made in the Stripe Dashboard while the webhook was stopped | PASS: "1 mismatch: Refunded amounts differ $30 vs $35" (`desktop-reconcile-mismatch.jpg`) |
| All 8 sandbox webhooks | 200, no duplicate events, no false "reversed outside Evntly" alerts |

### Mobile (browser emulation at 375 px, not a real phone)

- **Customer payments list and pay sheet:** fit, no overflow.
  - Screenshots: `mobile-customer-payments.jpg`, `mobile-customer-pay-button.jpg`, `mobile-pay-sheet.jpg`.
- **Admin payments:** no page overflow.
  - The payments table scrolls sideways, so Refund buttons are off-screen
    until you scroll. Minor and not changed, per "don't redesign working
    screens".
  - Screenshots: `mobile-admin-top.jpg`, `mobile-admin-reconcile.jpg`.
- **Limitation:** emulation could not type into Stripe's card iframe, so the
  declined-card test ran at desktop size.

Screenshots are in `docs/payments/qa-2026-12-08/`.

### Emails

- **Checked by test assertions (subject and content):**
  - Vendor: "Payment received".
  - Customer: "Payment confirmed", with reference and receipt link.
  - "$X released for …".
  - "Refund issued".
  - Vendor: "Payout reversed" / "Payment refunded", with the share text.
- **Real delivery:** local runs skip `.test` addresses. Live delivery was
  checked afterwards in Resend; see section 9.

## 3. Crash between recording and email or transfer

| Crash point | What happens now |
| --- | --- |
| After the charge, before Evntly records it | Webhook, browser or cron records it; idempotent |
| After recording, before transfer | **Fixed:** the cron finishes the payout after 15 minutes, only if it was already authorised |
| Transfer sent, before Evntly records it | **Fixed:** the cron finds the transfer in Stripe and records it; nothing is sent twice |
| After recording, before the email | The email is **not** re-sent (known gap, low). The money and the screens are correct. |
| After the refund claim, before Stripe | The claim is released on any Stripe error; a hard crash leaves `refunded_cents` raised with no refund. "Check against Stripe" flags it as a mismatch. |

## 4. Auto-release: completely disabled (verified)

- **Code:** `AUTO_RELEASE_AVAILABLE = false` in `src/lib/payments/auto-release.ts`.
  Nothing outside that file and its test references it.
- **Vercel:** `vercel.json` has no crons.
- **Production database:**
  - `cron.job` has 17 jobs and no release job.
  - `app_settings` holds only `payments_enabled` and `payment_guard_mode`.
- **The new sweep never decides to release.** It only completes releases that
  a person already authorised, through the same claim function:
  - a vendor-approved milestone;
  - a deposit on a confirmed booking.

## 5. Security review (all four phases)

An independent review agent covered phases 1–4. It could not read
`server.ts`, so I reviewed that file myself.

**Fixed:** bugs 4 and 5 above (and bug 1 is also a money-safety issue).

**Open, low:**

- `adminReleaseDisputed` updates without checking the current state or the
  result.
- The webhook rejection table can grow under a flood of junk POSTs, and there
  is no body-size limit.
- Phase 1 rollback notes don't say to unschedule the purge cron.
- Admin payments loads 200 rows at most.
- Confirm retries share one rate-limit bucket.
- Connected-account events reach the same dispatcher. This is safe in
  practice: confirm re-fetches the payment from the platform and requires the
  matching checkout session.

**Verified safe:**

- Webhook signature checked against both secrets.
- Cron route is POST-only with a Bearer token; a wrong secret gives 401.
- `ADMIN_MFA_OPTIONAL` is not set in production.
- Admin actions need role admin plus aal2, both in the app and in
  `is_admin()`.

## 6. Deployment and migrations

- **Production:** `dpl_5jvEMDXY9g6B5Y4tyB7eyA7bcsf9` (`a700fc4`), READY.
- **Runtime errors in the last 24 hours:** only the 7 Dec 11:09–11:29
  payout-setup Connect errors, which were already resolved.
- **Migrations:**
  - prod and staging migration history match the repo migrations;
  - no conflict remotely;
  - the repo duplicate is fixed;
  - **this branch needs no migration**.
- **Merging deploys to production** through Vercel's git integration, so it
  needs your approval.

## 7. What needs you

### A. Fix the live Connect webhook (Stripe Dashboard, live mode)

**Done 8 Dec; see section 9.** These steps are kept for reference.

> Stripe's "Send test event" did not reach the Connect endpoint. To test it,
> resend a real `account.updated` from the endpoint's **Event deliveries**.

Before the fix, no live `account.updated` had arrived; the last one was 29 Oct,
in sandbox.

1. Go to dashboard.stripe.com, make sure **Test mode is OFF**, then
   **Developers → Webhooks** (Workbench → Webhooks).
2. Look for an endpoint whose **"Listen to"** says **Connected accounts**.
   - **If there isn't one:**
     1. Click **Add destination**.
     2. Choose **Connected accounts**, then the latest API version.
     3. Select the event `account.updated` (the only Connect event Evntly handles).
     4. Set the endpoint URL to `https://evntlyapp.com/api/stripe/webhook`.
     5. Save.
   - **If there is one:**
     - Check that its URL is exactly `https://evntlyapp.com/api/stripe/webhook`, not `www.` and not a preview URL.
     - Check that its status is **Enabled**.
     - Check that `account.updated` is in the event list.
3. Open that endpoint and click **Reveal signing secret** (it starts `whsec_`).
4. In Vercel → evntly project → Settings → Environment Variables →
   **Production**, set `STRIPE_CONNECT_WEBHOOK_SECRET` to it yourself. Then
   redeploy production from the Vercel Deployments page (⋯ → Redeploy).
5. Back in Stripe, check the Connect endpoint.
   - Open it and click **Send test event**, choosing `account.updated`. The
     test event is not a charge.
   - Its **Event deliveries** should show **200**.
   - Tell me when that's done and I'll confirm the webhook receipt and
     rejection log read-only.
6. Also check that the platform endpoint ("Your account") has these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `charge.dispute.created`
   - `transfer.created`
   - `transfer.reversed`

### B. Real email check (no charge)

**Done 8 Dec; see section 9.**

1. Resend dashboard → Emails.
2. Open the live $1 test from 7 Dec 12:04–12:24 UTC and check that these
   show **Delivered**:
   - "Payment received";
   - "Payment confirmed";
   - "released";
   - "Refund issued".
3. Open one and check that the receipt link opens.
4. If they are missing, tell me before the next real booking.

### C. Physical phone test (no charge)

On your iPhone (Safari) **and** an Android phone if you have one:

1. Sign in as a customer with a booking that has an unpaid payment, and
   open the booking.
2. Tap **Pay**.
   - The sheet should fit the screen with no sideways scroll.
   - Card, expiry and CVC fields should be easy to tap, and the keyboard
     shouldn't cover the Pay button.
3. **Close the sheet without paying.**
   - The payment should stay unpaid.
   - Do **not** enter a real card: production is live mode.
4. Rotate to landscape and reopen the sheet; it should still be usable.
5. As admin, open **Admin → Payments**. Scroll the table sideways and check
   you can reach a Refund button. Don't press it.
6. Send me screenshots of anything that looks off.

> A real card test on a phone would be a live charge. Only do that with the
> existing $1 test booking if you want to, then refund it from Admin.

## 8. Rollback

- No migration is involved.
- **To undo #139:** redeploy `dpl_5jvEMDXY9g6B5Y4tyB7eyA7bcsf9` (`a700fc4`)
  from Vercel → Deployments. That build has the concurrent-refund bug, and
  it would also bring back the old Connect secret, so re-add the new one.
- **To stop all payments:** turn payments off under Admin → Payments, or set
  `payments_enabled=false` and `payment_guard_mode=log`.

## 9. After release (8 Dec)

### Release

| Step | Evidence |
| --- | --- |
| PR #139 merged | All CI checks passed (test-and-build, dependency-audit, sast, secret-scan, Vercel); merge commit `4f73e67` |
| Production deploy | `dpl_J31hbfnRKcJTqyyLYnYWKV1z6L5a`, READY; no runtime errors after it |
| Reconcile cron on the new code | 14:10 UTC run: `payments_reconcile`, `webhook_missing: 0`, no error |

### Live Connect webhook

| Step | Evidence |
| --- | --- |
| Cause | The Connect endpoint's signing secret (`we_1UjyoUD0dJAa5hOpzeF2cwkW`, "evntly-live-connect") didn't match `STRIPE_CONNECT_WEBHOOK_SECRET` in Vercel. Stripe showed 24 of 25 deliveries failing with 400, and production logged 11 `bad_signature` rejections in 24 hours |
| Fix | Sai replaced `STRIPE_CONNECT_WEBHOOK_SECRET` (Production) himself. Production was redeployed with the same `4f73e67` code: `dpl_kFckg7cbpZzDAawK5USwygorSEct` |
| Proof | A real `account.updated` (`evt_1Uk0JbRhLCQRddIn1Cflz2Gr`, vendor test account `acct_1Uk0EfRhLCQRddIn`) was resent from Stripe at 9:57:37 am AEDT. Stripe got **200** `{"received": true}`. Production stored and processed it in about 160 ms with no error, and logged no new rejections |
| Platform endpoint | `we_1UjynVD0dJAa5hOpLrNMu3sO` ("evntly-live-platform") is healthy. Its only failures were two 400s on 7 Dec at 10:51 pm AEDT, before the platform secret was fixed. Stripe retried both, and both succeeded |

### Real email delivery (Resend, live)

Every email from the live $1 test on 7 Dec shows **Delivered**:

| Email | To | Status |
| --- | --- | --- |
| Your vendor proposed a payment plan | customer | Delivered |
| Payment plan agreed | vendor | Delivered |
| Payment received: Full payment | vendor | Delivered |
| Ready for review: Full payment | customer | Delivered |
| $0.93 released for "Full payment" | vendor | Delivered |
| Refund issued: Full payment | customer | Delivered |

Admin alert emails were delivered too:

- "Stripe webhook rejected: bad_signature": the Connect secret issue above.
- "missing_signature": unsigned QA probes.

**Not yet sent for real:**

- the customer receipt, "Payment confirmed";
- the vendor's "Payment refunded" / "Payout reversed" notice.

Both were added in Phase 2, after the $1 test ran. Their content is covered
by unit tests. Check them in Resend after the next real payment and refund.
