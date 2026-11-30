# Mandatory listing requirements: second review (1 Dec 2026)

Sai asked for every mandatory field to be reviewed again, and whether the 3-photo minimum should differ by category. **Field changes marked "done" are on `feat/quote-profile`. The photo proposal needs Sai's decision and isn't built.**

## Every field a vendor must give today

| Field | When | Keep? | Why / change |
|---|---|---|---|
| Category | builder | **Keep** | Search and matching depend on it; prepared drafts pre-fill it |
| Business name | builder | **Keep** | Pre-filled for claims |
| Base suburb | builder | **Keep** | Map, travel and the "near me" search. Pre-filled for claims; one tap to confirm |
| At least 1 event type | builder | **Keep, but pre-select** | Recommendation, not built: pre-select the category's usual events (e.g. DJ → Party, Wedding, Birthday) for one-tap confirmation |
| Pricing model | builder | **Keep** | Quote-based businesses get "Custom quote" by default |
| Price amount | builder (not quote) | **Keep** | Only for hourly, fixed or from |
| Description | builder (optional step) | **Make required at submit: proposal** | Not enforced today, and 1 of 18 live listings has under 80 characters. Claims and the AI suggestion already write one for the vendor to confirm, so requiring a confirmed 80+ characters costs about one tap |
| ABN | save, or before submit with B4's flag | **Keep** | Legal and the vendor agreement. B4 moves it to just before submit |
| Vendor Service Agreement | save | **Keep** | Legal |
| GST registered | save | **Keep** (a tick, defaults to "no") | Tax wording on quotes |
| Phone | save | Already optional | |
| Ownership verified | before approval (claims) | **Keep** | Security (#109) |
| 3 photos | before submit | **Keep: see the category proposal** | |
| Package **or** quote profile | before submit | **Done** | Quote profile pre-filled with suggestions; confirm or edit |
| Quote reply time | quote profile | **Done: one tap** | Default suggestion is 24 h |
| Price display (quote vendors) | quote profile | **Done: one tap**, default "custom quote" | Range public only on an explicit tick |

## Should the photo minimum differ by category? Proposal for Sai

Production (30 Nov, genuine listings): photographers average 7.4 photos, videographers 6.3, MC 4.0, **DJs 2.3**; the caterer and event planner have 0. Photographers and videographers clear 3 easily. Service-led categories are where it bites.

| Category group | What customers judge | Proposed minimum to publish |
|---|---|---|
| **Visual work:** photographer, videographer, florist, decorator, makeup artist, cakes & desserts, caterer, venue | The work itself | **3 photos or clips of their own work (unchanged)** |
| **Service-led:** DJ, MC, celebrant, event planner | The person and how they run the day | **1 photo** (them at work, their setup, or a clear headshot) **plus** a confirmed description of 150+ characters. 3 photos still lift them in search |

**Quality safeguards (unchanged):**
- only the vendor's own photos, or photos they send us with written permission;
- never photos taken from their Instagram, website or a directory without permission;
- category illustrations stay as placeholders;
- every listing is reviewed by a person before going live.

**Expected effect:** of today's 4 incomplete live listings, the 2 DJs would need 1 photo instead of 3. DJ Valgen (3 photos) is already past either bar; his gap is the package, which the quote profile now solves.

**Decision for Sai:**
1. Approve the per-category minimum? It's one database function (`listing_completion`) plus checklist wording, with a test for each category.
2. Make a confirmed 80+ character description required at submit?
3. Pre-select usual event types per category?
