---
name: bump-and-update
description: Bump every workspace package version (default `patch`) and, in patch mode, refresh external dependencies (minor → majors) with verification. Pre-release modes (`prepatch`/`prerelease`/`preminor`/`premajor`) bump only and leave changes uncommitted for external verification. Pushes only when the user asks for a PR. Use when the user asks to "update deps", "bump and update", or prepare a pre-release candidate.
---

# Bump and update

Two modes, selected by the first arg passed to the skill (default `patch`):

| Mode | Bump | Dep refresh | Local commit | Push |
|---|---|---|---|---|
| `patch` (default) | yes | yes (minor → majors) + audit | yes, on a feature branch | only if the user asked for a PR |
| `prepatch` / `prerelease` / `preminor` / `premajor` | yes | **no** | **no** (leaves changes uncommitted) | no |

Pre-release modes exist so the user can produce candidate versions (e.g. `0.5.3-0`), verify them externally via a test-util runner, and then either discard, finalize, or iterate — all from a working-tree state.

The skill never pushes `main` and never pushes tags. It pushes the feature branch and opens a PR only when the user asked for one (e.g. "bump deps (one pr)").

## Pre-flight

1. **Refuse to start on a dirty working tree.** Run `git status --short --untracked-files=no`. If any tracked file is modified, stop and tell the user to commit or stash first. Ignore untracked entries such as `.bashrc`, `.zshrc`, `.mcp.json`, `.gitconfig`, `.idea` and `.claude/settings.json`: the Claude Code sandbox creates them as placeholders while commands run.
2. **Confirm the workspace shape.** Expect `package.json` at root with scripts `pre-commit`, `build`, `post:update`. If they don't exist, this skill is in the wrong repo — stop and report.
3. **Determine mode** from args. Default is `patch`. Accept `patch`, `prepatch`, `prerelease`, `preminor`, `premajor`. Anything else: ask the user.
4. **Patch mode: branch first.** Run `git switch main` and `git pull`, then `git switch -c chore/bump-deps-<YYYY-MM-DD>`.

## Step 1 — Bump every workspace package

Bump in-place, no git tag, no commit. `BUMP` is the mode arg.

```bash
for pkg in packages/*/; do
    (cd "$pkg" && pnpm version "$BUMP" --no-git-tag-version --no-git-checks)
done
pnpm run ws:version:list
```

`--no-git-checks` is required: without it, pnpm's clean-tree check fails with `ERR_PNPM_UNCLEAN_WORKING_TREE` on the sandbox placeholders. Pre-flight has already confirmed that the tracked files are clean.

Applies to **every** package, including any marked deprecated (e.g. immer-reduxer) — keep versions ticking forward unless the user has explicitly excluded one.

Do **not** use `pnpm run ws:version:set:all` — it calls `gitCommitTagPush` which pushes immediately.

---

**If `BUMP` is a pre-release mode (prepatch/prerelease/preminor/premajor), STOP HERE.** Jump to the pre-release Report section. Do not run dep updates, do not commit.

---

## Step 2 — Minor dep updates (patch mode only)

The workspace's `pnpm run update` uses `-i` (interactive) which can't run from a skill. Use ncu non-interactively:

```bash
npx npm-check-updates --peer --target minor
pnpm run post:update
```

`.ncurc.json` has `upgrade: true`, so the first command writes the changes immediately — there is no separate "dry run then apply" step. It also already sets `root: true` and `workspaces: true`; do **not** pass `--root --workspaces` on the CLI — in this ncu version those flags suppress traversal and the run reports "No dependencies." Rely on the rc file.

`post:update` deletes `node_modules` and runs `pnpm i` cleanly.

`--peer` makes ncu honor peer-dependency constraints, so it'll skip upgrades that would break them. That's expected — those candidates will resurface in the majors pass.

## Step 3 — Verify minors

```bash
pnpm run pre-commit
pnpm run build
```

If anything fails: **stop, do not proceed to majors.** Report what broke; let the user decide whether to revert specific packages or fix forward.

## Step 4 — Major dep updates

```bash
npx npm-check-updates --peer --target latest
```

**Before installing, revert these known-broken majors.** ncu offers them even though they fail:
- `@babel/core`, `@babel/preset-env`, `@babel/preset-typescript` 8.x (root `package.json`): Jest 30 pulls Babel-7 syntax plugins, and under core 8 TypeScript generics fail to parse in Jest. Put back the 7.x versions from Step 2.
- `typescript` 7.x in `apps/web-ts/package.json`: ts-loader fails at runtime with `Cannot read properties of undefined (reading 'fileExists')`. Put back the previous version.

Check `git diff -U0 package.json apps/*/package.json` for these, and revert them with targeted `sed` edits. If you suspect one has become unblocked, test it on its own branch and leave it out of this run.

If no major updates remain after the reverts, skip `post:update` and Step 5 (the minor-step install still holds). Otherwise:

```bash
pnpm run post:update
```

## Step 5 — Verify majors

```bash
pnpm run pre-commit
pnpm run build
```

If failures appear, diagnose:
- Identify the failing dep(s) from the error.
- Try reverting just that dep's bump in `package.json` (preserve everything else), then `pnpm i` and rerun verification.
- If you can't recover, stop and report. Don't commit a half-broken state.

## Step 5b — pnpm pin

If `pnpm i` printed `Update available! X → Y`, bump the `packageManager` field in the root `package.json`. Keep the `+sha512.<hex>` suffix. The hex is the npm integrity value decoded from base64:

```bash
npm view pnpm@<Y> dist.integrity
echo '<base64 part after sha512->' | base64 -d | xxd -p -c 256
```

Then run `pnpm i`, which switches to the new pnpm, and rerun Step 5's verification.

## Step 5c — Audit

Dependabot misses some transitive vulnerabilities, so run:

```bash
pnpm audit
```

For each advisory, add an override to the `overrides:` block in `pnpm-workspace.yaml` (`"<pkg>@<vulnerable range>": "^<patched>"`), then `pnpm i`. If the override crosses a major version, smoke-test the consumer's code path, since builds often don't exercise it. Re-run `pnpm audit` until it reports nothing, and commit the overrides **separately** as `fix(deps): override <pkg> to <version>`, listing the GHSA ids.

## Step 6 — Commit locally (patch mode)

Stage files **by name**, never `git add -A` (it would stage the sandbox placeholders). Typically:

```bash
git status --short --untracked-files=no
git add package.json pnpm-lock.yaml pnpm-workspace.yaml harness/e2e/package.json apps/*/package.json packages/*/package.json
git commit -m "chore: bump workspace versions (patch) + refresh deps"
```

Commits are SSH-signed. The sandbox hides `~/.ssh`, so run `git commit` with the sandbox disabled. The body should list the new package versions, the dependencies that moved, any `minimumReleaseAgeExclude` entries pnpm added, and the majors held back and why. End with the Co-Authored-By line.

The pre-commit hook runs again here — that's a third verification pass and intended.

## Step 6b — Push + PR (only if the user asked for a PR)

Run each command on its own, with no `&&`, pipes or multi-line arguments, so `gh` and `git push` stay sandbox-excluded:

```bash
git push -u origin chore/bump-deps-<YYYY-MM-DD>
gh pr create --base main --head chore/bump-deps-<YYYY-MM-DD> --title "chore: bump workspace versions (patch) + refresh deps" --body-file $TMPDIR/pr-body.md
```

Write the PR body to a file first, and always pass it with `--body-file`: a multi-line `--body` puts `gh` back inside the sandbox, where it can't read its auth.

## Step 7 — Report

### Patch mode

Tell the user:
- New version of each workspace package (`pnpm run ws:version:list`).
- Summary of what dep ranges moved (group minor vs major).
- Anything ncu refused to upgrade and why (peer constraints), plus the known-broken majors you reverted in Step 4.
- `pnpm audit` result and any overrides added.
- Push state: the PR link, or **not pushed** if no PR was asked for.

### Pre-release mode

Tell the user:
- New pre-release version of each package (`pnpm run ws:version:list`).
- Changes are **uncommitted** in the working tree — ready for external verification.
- Next steps the user can take:
  - Run their test-util runner against the candidate.
  - If pass: commit the bump (stage `packages/*/package.json` by name, then `git commit -m "chore: <pkg> <version> candidate"`), or finalize by re-running this skill with `patch`.
  - If fail: `git restore .` to discard, then iterate.
  - To bump the pre-release counter (e.g. `0.5.3-0` → `0.5.3-1`), re-run with `prerelease`.

## Gotchas

- `.ncurc.json` writes on read — there is no dry-run mode in this repo.
- `ws:version:set:all` is **not** safe for this skill (it pushes); use the per-package loop instead.
- The workspace's `update` and `update:majors` scripts are interactive — bypass them with the raw `npx npm-check-updates` invocation above.
- `typescript` 7 at the root is blocked by peer constraints (`madge`, `ts-jest`, `typescript-eslint <6.1.0`); ncu skips it and says why. Flag it as a known follow-up rather than forcing it.
- `pnpm i` may add newly released packages to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` on its own. Keep those entries, and mention them in the commit and the report.
- The sandbox creates placeholder files (`.bashrc`, `.mcp.json`, `.claude/settings.json` …) while commands run. They make the tree look dirty, so use `--untracked-files=no`, `--no-git-checks`, and stage by name.
- Pre-release modes never run dep updates, even partial. If the user wants both a pre-release and a dep refresh, that's two separate invocations: first `prepatch` for the candidate, then `patch` (against a clean tree) for the dep refresh.
