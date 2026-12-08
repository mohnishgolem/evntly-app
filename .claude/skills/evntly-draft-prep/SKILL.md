---
name: evntly-draft-prep
description: Prepare an Evntly vendor's draft profile after they've said yes, from public sources only (their Instagram bio, their own website, ABN Lookup), with a source URL for every fact. Writes recovery-pack rows that Admin imports into the research queue for staff review. Never prices, never their photos, never their consent. Use for "prepare drafts for the vendors who said yes", "draft prep", "get X ready to claim".
---

# Evntly draft prep (Phase 4c)

**Goal:** staff spend under 3 minutes per vendor reviewing and sending. The vendor only reviews, verifies ownership, confirms their ABN, accepts the agreement and submits.

**Output:** `outreach/drafts/YYYY-MM-DD-prepared.csv` (git-ignored). Sai, or an admin, imports it at Admin → Vendor acquisition → Recovery queue (Check, then Import), runs research on the queue, reviews each preview and records the permission.

**Never sent from here.** No messages, links or claim actions.

## 0. Who qualifies

Only vendors who **said yes to us preparing their profile**, in their own words, in a thread we can quote: "yes please", "sure you can prepare it" and similar.
- Copy their exact words and the date into `evidence`.
- A like, an auto-reply, a published email or a public profile is **never** permission (see `src/lib/acquisition/discovery/consent.ts`).
- Check do-not-contact first, using production read-only: `select business_name, do_not_contact_at from vendor_prospects where business_name ilike '%<name>%'`. If it's set, skip them.

## 1. Research (public pages only, read like a person)

| Fact | Where | Rules |
|---|---|---|
| Business name | Instagram profile name or bio, their website title | Exactly as they write it |
| Category | Their own words | One Evntly category id (`src/lib/config.ts`) |
| Suburb and service areas | Bio ("Western Sydney · Hills"), contact page, "areas we cover" | Only places they name. Sydney only. Separate with `;` |
| Events | Bio or site ("weddings, birthdays, corporate") | Only what they say |
| About | Written in **our** words from the facts above | 1–3 plain sentences. No awards, years, reviews, "best", "luxury", or anything you can't point to. Never copy their sentences. |
| ABN | Their website footer or contact page; else **ABN Lookup** (abr.business.gov.au), searched by business or person name | Only when the registered name or trading name clearly matches **and** the state is NSW. Record the URL or "ABN Lookup". If unsure, leave it empty: the owner types theirs. |
| Packages | Services they list ("Wedding day", "Engagement shoot", "8 hours, online gallery") | Name and inclusions **only**. Never a price, even one they publish: the owner sets prices on their listing. |
| Photos | Don't download or attach anything | Note "photos: their Instagram" in `owner_words` only if they said "use my photos". Attaching comes in Phase 4b, with recorded permission. |
| Sources | Every page you used | `https://` URLs, separated by `;` |

**How to read:**
- Claude in Chrome, one profile at a time.
- Read-only: no follows, likes, DMs or scrolling through followers.
- Their website through normal page loads.
- No scraping scripts, no logged-in data beyond what any visitor sees, and nothing behind a login, captcha or robots.txt block.

**Duplicates:** before writing a row, check production (read-only) for the name, Instagram handle and website domain in `service_providers`, `vendor_listing_drafts` and `vendor_prospects`. If a listing or an open draft already exists, skip the row and say so. The import and the research step check again (`discovery_find_duplicates`, `prepare_assisted_draft`).

## 2. Write the rows

CSV header (columns the queue already knows, plus the research columns):

```
order,section,business,prospect_id,permission_class,evidence,channel,path,category_id,suburb,events,instagram_website,owner_words,about,service_areas,abn,abn_name,abn_source,packages,sources,message_1,message_2
```

**Field rules:**
- `permission_class` is `A1` (said yes to us preparing it).
- `evidence` is their exact words, the channel and the date (e.g. `Messenger 2 Dec 15:56: "Yes sure you can prepare it"`).
- `path` is `live email-matched draft: name@example.com (owner gave it)` **only** if they sent us that email themselves. Otherwise leave it empty: the link then uses the code-in-chat ownership check.
- `packages`: `Wedding day: 8 hours, online gallery | Engagement shoot: 1 hour`.

**Messages:** two short ones, with the claim link added by Admin.
- `message_1`: "Great! I've prepared your Evntly profile from your page. Here it is (only you can see it): [CLAIM LINK]"
- `message_2`: "Tap Claim, type the 6-digit code we email you, check the details, add a photo and tap Submit. If anything looks off, tell me and I'll fix it."

These state only verified facts. Don't claim one wording works better than another until the pilot measures it.

**The import refuses or flags:**
- invalid ABNs;
- any package line or description that contains a price;
- research with no source URL.

Fix those rather than working around them.

## 3. Hand-off

Reply with:
- N rows written;
- skipped rows, with the reason (no clear yes, duplicate, do-not-contact, outside Sydney);
- facts you couldn't verify, left empty for the owner;
- the file path and the import steps.

Time each vendor from opening their profile to writing their row. The goal is under 2 minutes of research, so staff review stays under 3. Report the median.
