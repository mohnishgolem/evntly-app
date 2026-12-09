# Git handover: Jarrah plan branches (1 Dec 2026)

Agents never push. Every command below is for you, from the main checkout `/Users/saigolem/evntly-app`. Your uncommitted work on `feat/ai-agents-phase1` was not touched.

## Branches (all local, committed)

| Branch | Base | Ships independently? | Migration | Flags / env |
|---|---|---|---|---|
| `feat/home-vendor-cta` | `origin/main` | Yes (before or after the release) | None | None |
| `fix/demo-listings-out` | `origin/main` | Yes | None | `SHOW_SAMPLE_LISTINGS=true` only on staging/dev if you want samples there |
| `feat/hide-bundles` | `origin/main` | Yes | None | `BUNDLES_ENABLED=on` restores bundles |
| `feat/unified-account` | `feat/home-vendor-cta` | After `feat/home-vendor-cta` | None | None (cookie `evntly_mode`, presentation only) |
| `feat/category-coverage` | `feat/vendor-discovery-engine` | After workstream C merges (needs migration 4 of the release) | None of its own | None |
| `docs/growth-strategy-50` | `feat/ai-agents-phase1` (PR #103) | With or after #103 | None | None |

Review each first:

```bash
git log --oneline origin/main..feat/home-vendor-cta
```

```bash
git diff origin/main...feat/home-vendor-cta --stat
```

## Recommended order

The integrated vendor acquisition release keeps its own sequence (`docs/vendor-acquisition/RELEASE-HANDOVER.md`). These branches don't change it. Each merge to `main` deploys; the release's deploy gate only exists once #109 is merged.

1. Homepage CTAs (independent):

```bash
git push -u origin feat/home-vendor-cta
```

2. Sample listings out (independent). Alternative with no deploy: set `HIDE_SAMPLE_LISTINGS=true` in Vercel → Production and redeploy.

```bash
git push -u origin fix/demo-listings-out
```

3. Bundles off (independent):

```bash
git push -u origin feat/hide-bundles
```

4. Unified account, after the homepage branch is on `main`:

```bash
git rebase --onto origin/main feat/home-vendor-cta feat/unified-account
```

```bash
git push -u origin feat/unified-account
```

5. After workstream C is merged to `main`, rebase coverage onto it:

```bash
git rebase --onto origin/main feat/vendor-discovery-engine feat/category-coverage
```

```bash
git push -u origin feat/category-coverage
```

6. Strategy, agents and skills (with #103):

```bash
git push -u origin docs/growth-strategy-50
```

## Overlaps to know about

- All three app branches merge cleanly with `integration/vendor-acquisition` and with each other (checked with `git merge-tree`).
- `feat/home-vendor-cta` renames the builder landing button "Start your free listing" → "Create my free listing". The release's `tests/e2e/vendor-journey.mjs` (lines ~179 and ~197) still looks for the old label; it was left alone to avoid a conflict. After both are on `main`, change those two strings, or the vendor-journey e2e will fail on that step.
- `docs/growth-strategy-50` edits `.claude/agents/evntly-vendor-acquisition.md` in hunks that don't overlap your uncommitted edits (step 4 and the report's scoreboard line), so committing your own work first and then merging should be clean.
- `.claude/launch.json` (uncommitted, yours) gained five preview entries: `home-ctas-real`, `hide-bundles-real`, `demo-listings-real`, `coverage-real`, `unified-real`.

## Rollback

- Any of the three app branches: Vercel → Deployments → Instant Rollback to the previous production deployment, or revert the merge commit. No database changes to undo.
- Samples: `SHOW_SAMPLE_LISTINGS=true` brings them back without a deploy of code (env change + redeploy).
- Bundles: `BUNDLES_ENABLED=on`.

## Clean up the worktrees afterwards

```bash
git worktree remove .claude/worktrees/home-ctas && git worktree remove .claude/worktrees/hide-bundles && git worktree remove .claude/worktrees/demo-listings && git worktree remove .claude/worktrees/category-coverage && git worktree remove .claude/worktrees/growth-strategy && git worktree remove .claude/worktrees/unified-account
```
