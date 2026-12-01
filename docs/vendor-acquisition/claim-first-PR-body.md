## Claim-first onboarding (behind `CLAIM_FIRST=off|pilot|on`)

A vendor who said yes in our DMs claims their prepared profile in about a minute: one consent tick (existing wording), one emailed code that proves both the account and ownership, then finish with 1 photo (3+ recommended) and submit.

**Default is off.** `pilot` gives the new journey only to invitations ticked "Claim-first pilot" in Admin → Vendor drafts.

### What's in it
- Claim page and focused journey: no bottom navigation on claim, code, save and saved screens; "Free to list" and the done-for-you offer appear once each; you can leave and resume, and the link lasts 14 days.
- Ownership: email_match only for an email the owner gave us themselves. Otherwise a channel code (fallback). A published email or domain never establishes ownership.
- Agreements: never asked twice. The fallback Save screen checks the current versions on the server; a new version still asks again.
- Invitations: 14 days. Expired links offer "Ask for a new link" (logged, team emailed). Reissue rotates the token on the same draft. Expired, cancelled and forwarded links can't claim.
- Photos: compressed in the browser (long edge ≤ 2560 px, EXIF/GPS removed); each upload saved immediately; dropped-connection message and retry.
- Reporting: separate KPIs (`.claude/skills/evntly-acquisition-truth/sql/vendor_kpis.sql`) with the legacy definition kept; pilot scorecard `docs/vendor-acquisition/claim-first-pilot-scorecard.sql`.
- ABN Lookup behind `ABR_GUID` (checksum + manual review otherwise).

### Database
`20261208090000_claim_first` (+ `supabase/rollbacks/…down.sql`). It must be applied before the app (deploy gate: 9 migrations). Changes:
- 1-photo minimum;
- open-claim index excludes revoked claims;
- one listing per claim, even under simultaneous saves;
- new funnel and draft event names;
- `vendor_onboarding` consent context.

The rollback archives pilot rows instead of deleting them.

### Tests (2 Dec, hosted staging)
| Suite | Result |
|---|---|
| Claim-first, pilot mode, 4 phone profiles (incl. forwarded-link decline) | 67/67 |
| Current flow, flag off | 74/74 |
| Simultaneous saves (DB) | 1 listing from 8 (local) / 15 (staging) |
| Rollback impact (transaction) | 7/7 |
| Reporting fixtures (KPIs, pilot scorecard) | 30/30 |
| Unit | 1,235 |

Report: docs/vendor-acquisition/claim-first-redesign.md §11–16; production steps: RELEASE-HANDOVER.md §8.

### Before merging
- [ ] Sai's two phone checks (Instagram → Safari; Messenger, email button, resend)
- [ ] Staging auth script run (email button → staging alias)
- [ ] Production migrations applied, `release_readiness()` all true
- [ ] Deploy with `CLAIM_FIRST=off`, then `pilot`

🤖 Generated with [Claude Code](https://claude.com/claude-code)
