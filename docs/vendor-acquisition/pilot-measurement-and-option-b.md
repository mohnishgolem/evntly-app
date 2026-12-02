# Claim-first pilot: what we measure, and assisted onboarding (Option B)

2 Dec 2026. No new features in #111; this is how we run and judge the pilot once it's live.

## 1. Pilot: the next 10 interested vendors after `CLAIM_FIRST=pilot`

**Who:**
- the next 10 vendors who say yes in a chat, in reply order;
- each prepared in Admin → Vendor drafts with "Claim-first pilot" ticked;
- no cherry-picking.

**Measured per vendor, from records, with no manual tracking** (`daily-conversion.sql`, plus `submitted_at` once that follow-up is applied):

| Measure | Source | Note |
|---|---|---|
| Claim link opened | `vendor_listing_drafts.claim_opened_at` | |
| Account created | auth user with the draft email, email confirmed | |
| Listing saved | `claimed_at` | |
| Submitted | `service_providers.submitted_at` (follow-up PR) | Until then: `updated_at`, labelled approx |
| Approved | `service_providers.status = 'approved'` | |
| **Human completion time** | `claimed_at − claim_opened_at` (claim) and `submitted_at − claimed_at` (finish) | **Real vendors only.** Automated test timings (8 s / 9 s on staging) are never reported as completion times. Synthetic and staff accounts are excluded by the canonical test-account block. |
| Needed manual help | Every help message we send is logged as a `vendor_prospect_events` note starting `ASSIST:` (e.g. `ASSIST: save steps`) | Counted per vendor: 0 means unaided |
| Abandonment reason | The vendor's own words in the chat (logged as `ABANDON: <reason>`), plus claim-page requests (`removal_requested`, `link_requested`) | Never guessed: no message means "no reason given" |

**Targets** (targets, not results):
- interested → registered 80%;
- registered → submitted 80%;
- claim under 60 s;
- prepared listing submitted under 3 min.

**Read-out:** after the 10th vendor has had 7 days, one table: each vendor's milestones, times, help needed and outcome.

## 2. Two onboarding options

**Option A, the vendor builds it:** `/become-a-vendor` builder → save → finish → submit. Unchanged.

**Option B, Evntly prepares it, the vendor reviews and submits.** This is today's assisted draft plus claim-first. What the vendor does, and why each step stays with them:

| Step | Who | Why it can't move to us |
|---|---|---|
| Says yes in the chat and gives their email | Vendor | Consent and ownership: only an email the **owner gave us** proves ownership on its own |
| Business details, description, events, quote details (or their own prices) | **Evntly prepares** | From their words and public pages only. Prices only ever come from them. |
| Open link → one tick → emailed code | Vendor | The tick is their acceptance of the Terms, Vendor Service Agreement and Privacy Policy. The code proves they control the email. Both are legal and security requirements. |
| ABN | Vendor | Their legal identity on the listing and invoices; typed and confirmed by them |
| Photo(s) | Vendor uploads, **or** ticks "use the photos I sent / from my website" and we add them (setup request with `photo_permission`) | They own the copyright, so we need their permission. Today we can only add photos after they've saved. |
| Check and Submit | Vendor | Their confirmation that the listing is accurate |

**Best case today:**
- 3 screens + mail app: tick, code, then ABN, photo and Submit;
- about 12 taps and 2 typed fields (code, ABN).

**Make Option B more effortless without touching consent, security or legal steps** (follow-ups, after the pilot proves the base journey):
1. **Photos with the draft:** when the owner has explicitly said "use my website/Instagram photos", the admin attaches up to 3 to the draft, and they're added on claim. Removes the upload step and the wait for staff. Needs storage handling before an account exists, so it's a design task, not a quick fix.
2. **ABN prefill from ABN Lookup:** we prepare the ABN found on the ABR for their business name, and they confirm it ("Is this yours?"). Needs the free ABR GUID (`ABR_GUID`, already optional in #111).
3. **"Submit when ready" on the saved screen:** if the prepared listing already meets the rules after the claim (photo + ABN prepared as above), go straight to one "Check and submit" screen.

With 1–3, Option B becomes: open link, tick, code, confirm ABN, submit. That's under a minute of their time, with every consent and ownership gate intact.

**Not proposed:**
- submitting on the vendor's behalf;
- pre-accepting terms;
- claiming without the emailed code;
- using photos they haven't explicitly allowed.
