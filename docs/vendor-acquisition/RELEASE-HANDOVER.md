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
