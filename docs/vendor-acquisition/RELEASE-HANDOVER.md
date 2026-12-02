# Vendor acquisition release: the one release sequence (1 Dec 2026)

**Nothing has been pushed, merged, deployed, applied to production, sent or bought.** This file replaces every earlier release sequence. Every command is for you to run from the main checkout (`/Users/saigolem/evntly-app`) after review. Agents never push.

## 0. Facts this sequence is built on (checked 1 Dec)

- **Every merge to `main` deploys to production automatically** (Vercel project `evntly`; the last 9 production deployments are all `main` merges; no custom environments).
- **Production changed today:** #110 (drafts across browsers, claim links for self drafts) is live, with its migration (`20261201000249_vendor_draft_pending_owner` in production's history). All release branches now contain it (`origin/main` 622a82f) and #109's final tip.
- **Deploy gate (in #109, inside `npm run build`):** a production build calls `public.release_readiness()` and **fails unless all 7 migrations below (and #110's, already live) are installed**. Vercel then keeps the current site live. Proven both ways: against production today it prints `BLOCKED … missing: all 7`; against the rehearsed database it prints `OK`.
- **The current production app works on the migrated database** (`main` 622a82f against all 7 migrations, real Postgres/Auth): so the database goes first.

## 1. Branches and PRs (stacked)

| Order | Branch | Tip (1 Dec) | PR base | What |
|---|---|---|---|---|
| 1 | `feat/claim-without-email` (#109, draft PR exists) | b122055 | `main` | Claims + ownership verification + business-email verification + hardening + **deploy gate** |
| 2 | `feat/funnel-visitor-attribution` (B1) | 2ad0c35 | #109 | Funnel events (required), visitor id |
| 3 | `feat/passwordless-email-signin` (B2) | 7dea783 | B1 | Email-code sign-in |
| 4 | `feat/single-vendor-entry` (B3) | 2783b1e | B2 | One entry point |
| 5 | `feat/claim-three-screens` (B4) | 98905cb | B3 | 3-screen claim, ABN later, paperwork gate |
| 6 | `feat/quote-profile` | c8c42e2 | #109 | Quote profile, pricing visibility, per-category minimum, 80/150 descriptions, finish-page description editor, `release_readiness()` |
| 7 | `feat/vendor-discovery-engine` (C) | 5b0ba50 | #109 | Discovery, previews, recovery queue, workspace |

`integration/vendor-acquisition` (332467f + this doc, local only) = all of the above merged; every combined test ran there. Check ancestry before pushing:

```bash
for b in feat/funnel-visitor-attribution feat/passwordless-email-signin feat/single-vendor-entry feat/claim-three-screens feat/quote-profile feat/vendor-discovery-engine; do git merge-base --is-ancestor feat/claim-without-email $b && git merge-base --is-ancestor origin/main $b && echo "ok $b"; done
```

## 2. Day 0: the database first (all 7 migrations, in this order)

| # | File | Needed by | Check (read-only) |
|---|---|---|---|
| 1 | `20261201100000_claim_ownership_verification` | #109 | `select to_regprocedure('public.admin_ownership_action(uuid,uuid,text,text,text)')` |
| 2 | `20261202100000_claim_funnel_events` (**renumbered**: `20261202090000` is #110's) | B1, **funnel analytics (required)** | trigger `vendor_listing_drafts_ownership_verified_funnel` exists |
| 3 | `20261203090000_listing_submit_requirements` | B4 | `select to_regprocedure('public.listing_submit_blockers(text)')` |
| 4 | `20261204090000_vendor_discovery` | C | `select to_regclass('public.vendor_research_previews')` |
| 5 | `20261205090000_business_email_verification` | #109 | `select to_regclass('public.shared_email_domains')` |
| 6 | `20261206090000_quote_profile` | quote (public listing queries read its price columns) | `select to_regclass('public.service_provider_quote_ranges')` |
| 7 | `20261207090000_category_photo_minimum` | quote; **rules live once applied** (3 photos, or 1 + 150-character description for DJ/MC/celebrant/planner; 80-character description for everyone else) | `select public.release_readiness()` all `true` |

Rehearsed today on a database rebuilt to match production (schema fingerprint identical on 12 object kinds, including #110), with `tests/e2e/real-supabase/rebuild-staging.sh`: each migration under a second; `release_readiness()` all true.

Steps (you, in a terminal; `PROD_DB_URL` from the Supabase dashboard, never pasted anywhere else):

```bash
cd /Users/saigolem/evntly-app/.claude/worktrees/integration
```

```bash
for f in 20261201100000_claim_ownership_verification 20261202100000_claim_funnel_events 20261203090000_listing_submit_requirements 20261204090000_vendor_discovery 20261205090000_business_email_verification 20261206090000_quote_profile 20261207090000_category_photo_minimum; do psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -1 -f supabase/migrations/$f.sql || break; done
```

```bash
psql "$PROD_DB_URL" -c "notify pgrst, 'reload schema'" -c "select public.release_readiness()"
```

Then confirm the gate passes (public key only):

```bash
VERCEL_ENV=production NEXT_PUBLIC_SUPABASE_URL=https://pzeosxtdulveuywhmkfe.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_T_-ozP45Mnc41dJeTJO8Iw_QWL6pxRI node scripts/release/check-db-ready.mjs
```

Before Day 0 (read-only, done 1 Dec): no unique-index conflicts; 0 of 17 approved listings blocked by the ownership gate; 2 approved listings are short of the new description minimum (MB Photomedia 50/80, Dj Andrew James 114/150): **they stay live** (the gate only runs when a listing becomes approved) and are on the grace list.

## 3. Then the app: push, PRs, merge in order

```bash
git push origin feat/claim-without-email
```

```bash
git push -u origin feat/funnel-visitor-attribution feat/passwordless-email-signin feat/single-vendor-entry feat/claim-three-screens feat/quote-profile feat/vendor-discovery-engine
```

(#109 is a fast-forward of what's on GitHub; the others are new.) PR bodies: B in `side-session-notes/…/workstream-b/HANDOVER.md`, C in `side-session-notes/…/HANDOVER.md`, quote in `side-session-notes/…/release/PR_BODY-quote-profile.md`.

Merge order (each merge deploys; the gate holds any build whose migrations are missing):
1. **#109** → `main`. Smoke: home, a vendor page, `/become-a-vendor`, admin → Vendor drafts.
2. **B1 → B2 → B3 → B4**, retargeting each to `main` after the previous one merges.
3. **quote**: merge `main` into it first; two files overlap with B4 (`src/app/vendor-dashboard/finish/page.tsx`, `src/components/listing-completion.tsx`): keep both sides exactly as in `integration/vendor-acquisition` (`git show integration/vendor-acquisition:<file>`).
4. **C**: merges cleanly.

All flags are OFF at merge.

## 4. Flags, in this order (Vercel → Production env, then redeploy)

1. `CLAIM_FUNNEL_EVENTS=on` (**required**: the funnel is how the pilot is measured) and `NEXT_PUBLIC_VISITOR_COOKIE=on` (build-time; Privacy Policy sentence is in B1).
2. `LISTING_QUOTE_PROFILE=on`.
3. Paste the **Magic link** template from `supabase/email-templates/README.md` (it must contain `{{ .Token }}`), OTP length 6, then `PASSWORDLESS_VENDOR_SIGNIN=on`. Without the template, returning vendors on a new device get a link and no code (seen on the test stack).
4. `SINGLE_VENDOR_ENTRY=on`, then `CLAIM_THREE_SCREENS=on`, then `CLAIM_SAVE_BEFORE_ABN=on`.
5. `CLAIM_BUSINESS_EMAIL_VERIFY=on` (optional, any time after migration 5).

## 5. Rollback

1. Turn the flags off (reverse order).
2. App: Vercel → Deployments → **Instant Rollback** to `dpl_P5vBsdyZj8mhMCEuHzWgUXcKoZsP` (622a82f, today's production). No rebuild, so the gate isn't involved.
3. Database only if needed, **newest first**: `supabase/rollbacks/<version>.down.sql` for 7 → 1 (`psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -1 -f …`). Tested today on the rehearsed database: all 7 roll back cleanly, newest first. By design the claim rollback **keeps** the protection for existing claims (approval gate, guard, ownership columns, audit log: 17 columns, 15 constraints, 5 functions, 4 triggers, 1 table stay), so the schema is not byte-identical to today's production; today's production app (622a82f) passes its real-database journey on the rolled-back database (30/32, the 2 misses are a test-fixture count, the same as on today's schema).
4. While the database is rolled back, new production builds of the release code are blocked by the gate (intended). To deploy something else deliberately, set `RELEASE_GATE=off` in Vercel, deploy, remove it.

## 6. Test and security results (1 Dec, after merging #110)

See `docs/vendor-acquisition/GO-NO-GO-1-dec.md` for the decision, every suite, the screenshots and what remains.

## 7. Repository safeguards (for your review)

- Pre-push hook (blocks any linked worktree and any agent shell):

```bash
diff /Users/saigolem/evntly-app/.git/hooks/pre-push "/Users/saigolem/Library/Application Support/Claude/side-session-notes/local_064ab652-4f2e-4d4f-bc27-cd08274fa41a/release/pre-push.proposed"
```

- Claude Code deny rules (push, PR create/merge, production deploys and migrations, Vercel env/promote/rollback, Supabase `apply_migration`): `side-session-notes/…/release/claude-deny-rules.json`, to merge into `~/.claude/settings.json` → `permissions.deny`. Note: it also blocks agents from applying migrations to staging through the Supabase connector (the staging script uses `psql` with a URL you provide).
- GitHub branch protection on `main` (require PR + 1 approval) is the real lock.

## 8. Claim-first addendum (2 Dec 2026): backup, migration 8, deploy off, smoke, pilot

Each step needs your approval; agents do none of them. Production checked read-only on 2 Dec:
- none of the 9 release migrations is applied yet;
- 32 listings;
- 302 prospects, 42 marked interested.

**8.1 Backup (before Day 0)**
1. Supabase dashboard → Database → Backups: note the latest automatic backup time, and whether point-in-time recovery is on for this plan.
2. Take your own logical backup. It stays on your Mac and never goes into the repo:

```bash
mkdir -p ~/evntly-backups && chmod 700 ~/evntly-backups
```

```bash
pg_dump "$PROD_DB_URL" --format=custom --no-owner --file ~/evntly-backups/prod-$(date +%Y%m%d-%H%M).dump && chmod 600 ~/evntly-backups/prod-*.dump
```

```bash
pg_restore --list "$(ls -t ~/evntly-backups/prod-*.dump | head -1)" | grep -c "TABLE DATA"
```

(The last command should print a few dozen. If it's 0, stop: the backup didn't work.)

**8.2 Migration 8** (after the 7 in section 2, same window):

```bash
psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261208090000_claim_first.sql
```

```bash
psql "$PROD_DB_URL" -c "notify pgrst, 'reload schema'" -c "select public.release_readiness()"
```

All 9 must be `true`, and `check-db-ready.mjs` (section 2) must print OK.

**Takes effect for EVERY vendor as soon as it's applied, whatever the flag:**
- one photo is enough to submit, in every category (the app says 3+ recommended);
- a claim can never make two listings;
- cancelled claims are ignored.

It was rehearsed on staging: roll back → apply → roll back → re-apply, with no data change.

**8.3 Deploy with the flag off.** Don't set `CLAIM_FIRST` in Vercel (unset = off), merge as in section 3, then:

```bash
node tests/e2e/real-supabase/production-smoke.mjs https://evntlyapp.com off
```

Expect 15/15. Before this release it's 14/15: the vendor sign-in page ships with it. Then, by hand:
- an existing vendor's dashboard and finish page;
- Admin → Vendor drafts opens;
- an existing approved listing still shows publicly.

**8.4 Pilot (separate approval)**
1. Set `CLAIM_FIRST=pilot` in Vercel → Production and redeploy.
2. Run `production-smoke.mjs https://evntlyapp.com pilot`.
3. Dry run: prepare a draft for a team inbox with "they gave it to us" and **Claim-first pilot** ticked. Claim it on a real iPhone from Instagram, then revoke it.
4. Then follow `outreach/claim-first-pilot/README.md`.

**8.5 Rollback, fastest first**
1. Unset `CLAIM_FIRST` and redeploy: vendors already claimed or submitted carry on (tested).
2. Revoke unclaimed pilot drafts.
3. Vercel Instant Rollback.
4. Database, only if migration 8 itself is at fault:

```bash
psql "$PROD_DB_URL" -v ON_ERROR_STOP=1 -1 -f supabase/rollbacks/20261208090000_claim_first.down.sql
```

What the rollback does: listings, photos and consents stay; pilot funnel rows move to `archive.*`; the old photo rule returns, so a 1-photo listing awaiting review needs more photos before it can be approved. Tested inside a transaction on local and staging (`tests/e2e/real-supabase/claim-rollback-impact.sh`).

## 9. Decision 2 Dec 2026: one release PR (#111) replaces the stacked PRs

Sai chose to ship everything as **one PR to `main`**: [#111](https://github.com/mohnishgolem/evntly-app/pull/111), `feat/claim-first-onboarding` → `main`. It contains #109, B1–B4, quote, discovery and claim-first. **Section 3's merge order no longer applies.** Sections 2, 4, 5 and 8 still do.

1. Before:
   - the real-phone checks pass;
   - the staging auth script has run;
   - #111 CI is green.
2. Backup (§8.1). Apply the 7 migrations (§2), then migration 8 (§8.2). `release_readiness()` 9/9; `check-db-ready.mjs` OK.
3. Mark #111 ready and merge it with every flag off (that deploys production). Then smoke (§8.3): 15/15, plus the manual checks.
4. Flags in §4 order. Then `CLAIM_FIRST=pilot` (§8.4), separately approved.
5. After it's live, close #109 and the other stacked PRs as superseded.

Rollback: as in §5 and §8.5. Instant Rollback targets the production deployment from before the merge.
