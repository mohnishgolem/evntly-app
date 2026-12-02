# Fewer manual ownership checks, same guarantee

Workstream B, PR 4. Status: **proposal for Sai to decide. Nothing is
implemented and `reserve_listing_draft` is unchanged.** Sai's brief says a
published email must not establish ownership automatically, so options 1 and
2 (which would auto-verify an email we confirmed on the business's official
site) go against the brief as written. Only Sai can change that. If he does,
the change belongs in its own migration beside the claim-hardening work,
reviewed on its own.

## The guarantee to keep

A prepared listing is approved only when someone has shown control of a
channel that **we already know belongs to the business**, and a person or an
unforgeable signal tied that channel to the business *before* the claim.
A claim link alone never counts. An email we merely found somewhere
(directory, scraped page) never auto-verifies.

Today:
- `email_match`: an email the owner gave us in conversation. Auto.
- `email_review`: an email found published. An admin checks it.
- `channel_code`: no email. The owner sends `EV-XXXXXX` from the business's
  Instagram, Facebook or website email. An admin checks where it came from.

Recovery-pack numbers (30 Nov): of 34 interested prospects, 2 agreed to a
prepared draft, and both have a published email. So `email_review` is the
manual check that matters first.

## Options

### 1. Official-domain email, with the domain recorded at preparation (recommended)
- **How:** when preparing a draft, the admin records the business's official
  website (checked once: it's the site linked from their Instagram or Google
  Business profile). Store its registrable domain (`studio.com.au`) on the
  draft. At claim, a verified account email **at exactly that domain**
  auto-verifies as `domain_match`.
- **Why it's safe:** a mailbox at the business's own domain is issued by
  whoever controls the domain. The provenance check happens when the draft is
  prepared, not afterwards from an arbitrary address.
- **Exclusions (hard-coded deny list):** free-mail and shared-hosting domains
  (gmail, outlook, icloud, bigpond, yahoo, wixsite.com, square.site,
  squarespace.com, myshopify.com, linktr.ee, business.site, and similar).
  Exact registrable-domain match only, never a suffix match.
- **Residual risk:** staff or ex-staff mailboxes at the domain. Mitigation:
  the admin still sees `domain_match` claims in the drafts list and can
  revoke them. Approval stays a human step either way.
- **Effort:** one column, one branch in `reserve_listing_draft`, and a
  public-suffix-aware domain parser.

### 2. Admin-confirmed published address = owner-provided
- **How:** the admin opens the business's own website or Instagram bio when
  preparing the draft and confirms the email is shown there. Record that as
  `email_source = 'official_site'` with the page URL. A verified claim with
  that email auto-verifies.
- **Safe because:** the check moves from "after the claim" to "when
  preparing", where the admin is already looking at the business. The same
  person, the same evidence, done once, and never for an address seen only
  in a directory.
- **Effort:** a new `email_source` value and a provenance URL. Smallest change.

### 3. Instagram/Facebook DM code read by our inbox (Meta Messaging API)
- **How:** Evntly's Instagram professional account receives the `EV-` code
  by DM. A webhook matches the sender's Instagram account to the handle
  recorded on the draft and verifies automatically.
- **Safe because:** Meta authenticates the sender; we compare against the
  handle we recorded before the claim.
- **Cost:** Meta app review (`instagram_manage_messages`), a webhook,
  storing sender ids. Weeks, not days. Worth it only if `channel_code`
  becomes common (none so far).

### 4. Website verification code (meta tag or file)
- The owner puts the code on their site, like Google Search Console.
- Strong, but most small event vendors can't edit their site quickly.
  Keep it as a fallback, not the default.

### Not acceptable
- Any published email without recorded provenance auto-verifying.
- Matching business names, ABN-registered names, or phone numbers. None of
  these prove control: ABN Lookup is public.
- Treating "opened the claim link" or "has the cookie" as proof.

## For Sai to decide
- **Keep the current rule** (any published email needs an admin check): no
  change. The cost is one manual check per published-email claim.
- **Allow option 2 and/or 1:** it removes that check for emails an admin has
  tied to the business's own site or domain *before* the claim. That is a
  policy change to the brief, not just a code change.
- Options 3 and 4 keep today's rule (nothing published auto-verifies) and
  only cut admin work for code claims. They are worth it only if code claims
  become common.
