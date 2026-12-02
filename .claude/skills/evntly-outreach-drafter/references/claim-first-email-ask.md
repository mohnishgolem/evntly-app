# After a "yes": the email question (claim-first, approved by Sai 1 Dec 2026)

Why: the email the owner gives us in the chat is what lets them claim in
about a minute. The code we email them then proves both their account and
that they own the business, so they never wait for a second code in their
DMs.

## The flow (drafts only; Sai sends)

1. Vendor says yes to us preparing their listing.
2. **Skip the question if we already have an email they gave us themselves**
   (they typed it to us in this chat or an earlier one, replied to our email
   from it, or filled our form). Check `vendor_prospects` and the thread first.
   An email we only *found* (website, Google, directory, Instagram bio) does
   NOT count: we still ask.
3. Otherwise draft this one reply (no link yet):
   > Great! I can prepare your free Evntly profile so you don't have to fill everything out yourself. What's the best email to send your invitation to?
4. When they reply with an email: prepare the draft in Admin → Vendor drafts
   with that email and **"Where did the email come from: they gave it to us"**
   (`owner_provided`), tick **Claim-first pilot** while the pilot runs, and the permission note ("said yes + gave email in IG
   DM, <date>"). That binds the link to that inbox: anyone else holding the
   link can't claim it, and the address is never shown on the claim page.
5. Draft the link message in the same thread:
   > Here's your private link: <link> Tap "Claim my profile" and type the code we email you. Takes about a minute.
6. If they'd rather not give an email, or don't answer within a day, send the
   link anyway (no email on the draft). They type their own email and we
   send the ownership code into this chat later (the fallback). Don't chase
   for the email.

## Rules

- Drafts only. Never send, never message a vendor without Sai's approval.
- Short, trust-first, no payment talk, link only after yes (DM style).
- Never ask for anything else at this point (no ABN, no photos, no phone).
- Always prepare the draft from the prospect (so it carries `prospect_id`):
  the conversion review compares drafts with and without an owner-given
  email to see whether the question costs us vendors
  (docs/vendor-acquisition/claim-first-funnel.sql). No extra logging needed.
- If someone presses "Not my business" or "Not interested" on the claim page,
  nothing is removed automatically (a forwarded link could be misused). The
  team gets an email: pause all outreach to that business, confirm once in the
  original chat within 2 business days, then revoke the draft and mark the
  prospect do-not-contact (Spam Act: honour opt-outs within 5 business days).
