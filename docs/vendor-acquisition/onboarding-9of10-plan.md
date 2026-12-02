# Vendor onboarding to 9/10: plan (2 Dec 2026)

Goal: once a vendor says yes, Evntly does almost everything. The vendor reviews, verifies, accepts the agreement and submits.

Targets (to validate with real vendors in the pilot, not assumed):
- claim in < 60 s;
- submit in < 3 min;
- staff preparation < 3 min;
- no email round trip;
- no package price for quote-based businesses;
- no password;
- no suspicious links.

Nothing below is built or deployed. Each item needs Sai's approval.

---

## A. Release blockers (PR #111)

| # | Item | Who | Status |
|---|---|---|---|
| A1 | Push the 2 docs commits (`36e4855`, `448d67b`, GO/NO-GO results) | Sai | Ready |
| A2 | Real-phone checks: Instagram and Messenger in-app browsers (steps in `outreach/RELEASE-YOUR-STEPS-2-dec.md`, updated below) | Sai | Staging runs the merged build (`evntly-a6jjl5ek7`); links and watcher are ready |
| A3 | Production: Supabase → Authentication → Rate limits → "Emails sent per hour" comfortably above expected claims per hour. Staging's low limit blocked a run today. | Sai | To check |
| A4 | Production sequence: backup → 9 migrations → `release_readiness()` → merge #111 (flags off) → smoke 15/15 → flags → `CLAIM_FIRST=pilot` | Sai, step by step | Ready (fingerprint matches the rehearsal) |

No new scope enters #111.

---

## B. Quick operational fixes (no code; this week)

| # | Fix | Why (evidence) |
|---|---|---|
| B1 | **Never send links through the Gmail connector.** It rewrites every URL (plain text and `href`) into a visible `google.com/url?q=…` redirect, in drafts and sends. Emails with links: Sai pastes our text into the Gmail app. Claim links go in the Messenger/IG thread. | Nathan's claim link arrived wrapped. 11 late-November cold emails were also wrapped (their `/become-a-vendor` links). Rule saved. |
| B2 | **Rotate Nathan's link.** Admin → Vendor drafts → Nathan Cassar MC → **New link**; the old one stops working. | It's the only claim link exposed in a third-party redirect (Google saw the token). Low risk: it's bound to his email, so nobody else can save it. Rotating costs nothing. All other links went by Messenger. |
| B3 | **Send the link in the same thread, straight after the yes,** while they're still there. | Observed (2 vs 2 vendors, not a measured effect): Anna and Vision & Co. got links minutes after their yes and opened them within 5–11 min. Suren and Kris got theirs hours to a day later and haven't opened them. The pilot will test this. |
| B4 | **Rewrite the link message:** one line saying it's already prepared, then the link, then the steps in a second message (see C below). | Hypothesis, not measured: telling vendors the profile is already prepared, and keeping the link apart from the instructions, may raise opens. The pilot measures it. Messages state only verified facts (free, private until submitted, reviewed by a person). |
| B5 | **One nudge at 24 h if not opened, then stop** (one follow-up rule). | Suren: "will do in evening", then nothing for 30 h. |
| B6 | **Count claim page views,** not just taps. Today `claim_opened_at` is only set on the button tap (`markClaimLinkOpened`), and production keeps 1 h of logs. | We can't tell whether Suren and Kris looked and left, or never looked. **Needs a small code change (C-list).** |

---

## C. Corrected messages (awaiting approval)

**Nathan.** Email, pasted into the Gmail app, after B2. Replace `[NEW LINK]` with the rotated link.
> Hi Nathan, quick correction from me, sorry! You already have an Evntly account from November, so there's no need to sign up again. The easiest way:
> 1) Log in at evntlyapp.com/login with mc@nathancassar.com.au (if you don't remember the password, tap "Forgot password?")
> 2) Then, in the same browser, open your private profile: [NEW LINK]
> 3) Tap Continue to the preview, then "Save my listing", add your ABN, 3 photos and one package (e.g. your wedding MC package and its price), and tap Submit
>
> Only you can see it until you submit and we've checked it. Or if it's easier, reply with a few photos and I'll add them for you.
> Sai, Evntly · evntlyapp.com · Reply "stop" and we won't email again.

(After the release, the claim-first page signs him in with a code. Steps 1 and 3 then shrink to "tap Claim, type the code".)

**Rajesh.** Recommendation: **don't resend.** His email's content is right, and only the evntlyapp.com sign-off was wrapped. A second email would use up his one follow-up for a cosmetic fix. If he replies, answer in that thread from the Gmail app. If you still want a clean copy:
> Hi Rajesh, Sai from Evntly again. Just resending without the odd link formatting from my last email! Weekend Studioz is saved and your ABN is in. Reply with 2–3 photos of events you've planned or styled (or your Instagram handle) and I'll add them for you to check.
> Sai, Evntly · evntlyapp.com · Reply "stop" and we won't email again.

**New link message template (after the yes, same thread):**
> 1. "Great! I've already prepared your Evntly profile from your page. Here it is (only you can see it): [link]"
> 2. "Tap Claim, type the 6-digit code we email you, add a photo and tap Submit. If anything looks off, tell me and I'll fix it."

---

## D. Remove the email round trip: channel code vs email first

The release (#109, inside #111) already supports a draft **without** an email:
- whoever opens the link types their email and verifies it by code;
- the listing saves;
- **ownership stays pending until they type a code Evntly posts in the business's own thread** (`codeMessage`, `adminMarkCodeSent`);
- the approval gate (DB trigger) blocks approval until then.

| | Email first (today) | Channel code (send link right after the yes) |
|---|---|---|
| Elapsed time | Hours: Monty and Jessica are still waiting to send their email | None: link sent in the same minute |
| Vendor effort | Reply with an email, then tick and code | Type the email on the page, then tick and code. Later, type an EV-code from our DM (can be after Submit). |
| Staff effort | Ask, wait, prepare, send | Prepare, send. On claim: paste the code message (1 copy, 1 paste) |
| Security | Strongest: only that email can save; a forwarded link is useless | A forwarded link can be **claimed** but never **approved** without the code from the business's own thread. The code message names the masked claimant, so the owner can say "not me". |
| Failure mode | Vendor never sends the email | Someone else claims first: claim taken, admin rejects ownership and reissues |

**Recommendation:** pilot both.
- Channel code when the yes comes in a business's own DM thread (IG business account, Page, Marketplace seller).
- Email first when the email is already known.
- Measure open → submit for each.

No code is needed for the basic path. A small staff aid: a "claimed, send code" alert in Admin, plus the code message ready to copy.

---

## E. Fully assisted onboarding (Option B): what Evntly can prepare

| Item | Today | Change needed | Rule |
|---|---|---|---|
| Business name, description, categories, event types | ✓ admin form | None | Owner's own words or public pages |
| Service areas | City only (`locationsServiced = [city]`) | Add an areas field to the draft (small) | From their own site or bio |
| Quote requirements | ✓ (2 Dec, PR #111) | None | Never a price |
| Packages without prices | Unpriced draft packages are **dropped** (`approvedPackages` needs a price ≥ 1) | Carry name and inclusions, and the vendor adds the price before it counts (medium) | Prices only from the owner |
| ABN | Vendor types it | Admin finds it on ABN Lookup (official public record), saves it on the draft, and the vendor sees "Is this your ABN? 12 345 … (registered name)" with one tap to confirm. Needs `ABR_GUID` (free) and a draft field. (Medium) | ABN Lookup only; the vendor confirms |
| Photos | Only after saving (setup request) | Admin attaches 1–6 photos to the draft **with a recorded permission note** ("yes, use my website photos"); copied into the portfolio on claim. Needs a private draft-photos bucket and copy-on-claim. (Larger) | Only with explicit permission, recorded |
| Agreement, ownership, Submit | Vendor | **Never automated** | Legal and security |

With E done, the vendor's whole job is: open the link, tick, type the code, confirm the ABN, tap Submit.

---

## F. Staff workload: 10–15 min → < 3 min

| Step today | Minutes | Change |
|---|---|---|
| Research the business (site, IG bio) | 4–6 | Research agent fills a structured draft (name, about, categories, areas, published prices, ABN candidate, source URLs) from **public pages only** |
| Fill the admin form (~12 fields) | 3–4 | **"Import prepared draft"** in Vendor drafts: paste or upload the agent's JSON, review, click Create. Duplicate and do-not-contact checks already run in `prepare_assisted_draft`. |
| Copy and send link, then mark sent | 1–2 | Separate events: **`link_copied`** (automatic on Copy) and **`link_sent`** (only when staff confirm it went out). "Copied" never counts as "sent". |
| Ask for the email, wait | Hours | Channel code (D) |
| Help messages | 2–5 | Claim-first page and the new message template (B4) |

Target: about 2–3 min of review per vendor.

---

## G. Self-service: 7 questions → 3 screens

Today's builder: category · name · location · events · pricing · about (optional) · packages (optional).

| New screen | Contents | Notes |
|---|---|---|
| 1. Your business | Category tiles, business name, suburb, on one screen | Three required basics together |
| 2. Events and pricing | Event types preselected by category (editable) + pricing with "Custom quote" as a one-tap option | Removes a whole screen |
| 3. Preview → Save | Email + code (no password), one tick | Same as claim-first |
| Later, on the finish page | About (prefilled suggestion), packages or quote details, photo, ABN | Progressive completion; Submit needs only what review needs |

Verification and compliance are unchanged: email code, the agreement tick, ABN and a photo before approval, and the approval gate.

---

## H. Order of work (after #111 is live, each with approval)

1. **Pilot** with the next 10 interested vendors. Measure real open, claim and submit times, help needed and abandonment (`pilot-measurement-and-option-b.md`).
2. **Small code (one PR):**
   - claim page view tracking (B6), filtering link-preview bots;
   - `link_copied` vs `link_sent` (F);
   - draft service areas (E);
   - a short `/c/<22-char token>` path on evntlyapp.com (16-byte token, still 128-bit; old links keep working);
   - a per-claim link preview title ("Your Evntly profile is ready").
3. **Medium:** ABN prefill with confirm, unpriced packages, the "Import prepared draft" admin workflow.
4. **Larger:** photos attached with permission; the self-service 3-screen builder.
5. **Paid ads:** only after the pilot shows real conversion, and after G for self-service traffic.
