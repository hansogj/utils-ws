# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Node / pnpm setup

- **Node**: managed by nvm. `.nvmrc` pins the version — run `nvm use` if your node is wrong.
- **pnpm**: installed as an npm global under nvm (`npm install -g pnpm`). Do not suggest `corepack enable` or any other install method — corepack is not in use on this machine. The global pnpm only bootstraps: pnpm 12 reads the `packageManager` field in `package.json` and switches itself to that exact version (downloaded into `~/.local/share/pnpm/package-manager-store`). CI (`pnpm/action-setup` with no `version`) and the harness Dockerfile (same npm-global bootstrap as here) read the same field, so it is the single pin for every environment. When bumping it, keep the `+sha512.<hex>` suffix: the hex is the npm `dist.integrity` value base64-decoded (`npm view pnpm@<v> dist.integrity`).
- **7-day release quarantine**: `minimumReleaseAge: 10080` in `pnpm-workspace.yaml`. pnpm refuses to resolve versions younger than 7 days, and `npm-check-updates` reads the same setting as its cooldown. Only a security fix that can't wait should get a `minimumReleaseAgeExclude` entry. Remove the entry once the version is older than 7 days.
- Useful aliases: `pn` → pnpm, `pnr` → pnpm run, `pn-fi` → wipe + reinstall, `pn-freeze` → frozen reinstall.
- Do not run `npm install` or `yarn` — `preinstall: only-allow pnpm` will reject them.
- Lockfile is `pnpm-lock.yaml`. The project `.npmrc` pins `inject-workspace-packages=true` so the lockfile and CI agree regardless of any contributor's global `~/.npmrc`; if `pnpm i` warns about unknown pnpm-style configs leaking from global, expect a similar CI `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` next time one of them gets baked into the lockfile — pin it here.

## Common commands

Run from the repo root:

- `pnpm i --frozen-lockfile` — install
- `pnpm run build` — build every package (`pnpm -r build`)
- `pnpm test` — run all Jest tests (runs serially with `--runInBand`, uses `NODE_ICU_DATA=node_modules/full-icu`)
- `pnpm run test:watch` — watch mode
- `pnpm run test:coverage` — coverage report
- `pnpm run lint` — ESLint on `packages/**/src`
- `pnpm run ws:ts` — `tsc --noEmit` across every package (the per-package `ts` script)
- `pnpm run circularity:check` — `madge` circular-dependency check over `./packages`
- `pnpm run pre-commit` — runs `ws:ts` → `circularity:check` → `lint` → `test` (also wired via husky)

Run a single test file:

```bash
pnpm test -- packages/array.utils/src/defined/some-file.spec.ts
# or by name pattern:
pnpm test -- -t "name of test"
```

Jest pattern is `**/*.spec.{ts,tsx,js}`. There is no per-package jest config — the root `jest` config in `package.json` matches across the whole workspace.

## Scaffolding a new package

```bash
pnpm run generate -- "<name-of-package>"
```

`scripts/generate.js` creates `packages/<name>/`, runs `pnpm init`, rewrites the new `package.json` with the standard build/clean/ts scripts and publish config, copies `tsconfig.pkg.json` + `webpack.config.js` + `.npmignore`, and inserts a link into the root README at the `package-list-placeholder-do-not-remove` marker. Don't hand-edit that placeholder line.

Internal cross-package deps use `workspace:*`:

```bash
cd packages/<target> && pnpm add --workspace <name-of-package>
```

## Versioning & publishing

- `pnpm run ws:version:set:all --bump=<major|minor|patch|...>` — bumps every package together and tags via `scripts/ws-scripts.sh`. The shell script function `gitCommitTagPush` runs `git commit -a --no-verify` then `git tag` then `git push --follow-tags`, using `<package-name>@<version>` as the tag.
- Single-package bump: `cd packages/<target> && pnpm version <strategy> && ../../scripts/ws-scripts.sh gitCommitTagPush`
- Publish: `pnpm run build && pnpm -r publish --access=public` (or per package).

`scripts/ws-scripts.sh` is the dispatcher. It holds the three helpers that don't have clean pnpm built-ins: `version` (current-vs-published comparison), `gitCommitTagPush` (custom `<pkg-name>@<version>` tag format), and `set-version` (the two combined). The `ws:*` npm scripts that need per-package iteration use `pnpm -r exec ../../scripts/ws-scripts.sh <fn>` rather than a hand-rolled loop.

## Architecture

pnpm-workspace monorepo (`pnpm-workspace.yaml` → `packages/*`) of independently-versioned, independently-published `@hansogj/*` packages. There is no shared runtime layer — each package builds and publishes its own `dist/`.

**TypeScript layout.** Root `tsconfig.build.json` is the shared compiler-options base; each package extends it via its own `tsconfig.pkg.json` (created by `scripts/generate.js`). Root `tsconfig.json` is for IDE/workspace-wide checks only. `tsconfig.eslint.json` is consumed by the ESLint parser (`parserOptions.project`).

**Build pipelines differ by package — do not assume one shape:**

- `find-js`, `abonnement-js`, `maybe` — webpack + ts-loader (`build:wp`), UMD output with `libraryTarget: 'umd'`. The shared `webpack.build.js` at the root provides the rules; each package's `webpack.config.js` extends it with `entry`/`output`. Entry is `src/index.ts` → `dist/index.js` for the first two; `maybe` is the outlier — single-file `src/maybe.ts` → `dist/maybe.js` (filename preserved for the published 2.x contract and the script-tag consumer in `apps/web-js`).
- `array.utils` — **modernized**: `type: "module"`, three-stage build (`tsc` for `.d.ts`, `vite build` for ESM `.js` + CJS `.cjs` per entry, `webpack` for multi-entry UMD bundles (`dist/index.umd.js`, `dist/defined/index.umd.js`, `dist/onEmpty/index.umd.js`, `dist/flatMap/index.umd.js`) — each sub-entry exposes its own `window` global (`window.defined`, `window.onEmpty`, ...) in addition to `window['array.utils']` for the umbrella, for the no-module script-tag consumer in `apps/web-js`). `package.json` `exports` map exposes `.`, `./defined`, `./onEmpty`, `./flatMap` with `types`/`import`/`require`/`default` conditions; legacy `./dist/*` wildcard kept during the transition. `sideEffects` lists the polyfill-bearing entries so consumers can tree-shake the pure ones. Rollup tree-shaking is disabled in `vite.config.ts` (`treeshake: false`) — static analysis can't see that `defined/polyfill.ts` and `onEmpty/onEmpty.ts` mutate `Array.prototype`, and disabling is cheaper than maintaining `/*#__PURE__*/` annotations for a tiny package. This is the template the other published packages will follow as they're modernized.
- `immer-reduxer` — `tsc` only (no webpack bundle), declarations emitted to `dist/`. `peerDependencies` cover `immer`, `redux`, `react-redux`.
- `git-prompt` — TypeScript (CommonJS). Built with `@vercel/ncc` into three CLI binaries (`git-prompt-co`, `git-prompt-commit`, `git-prompt-retry`) exposed via `bin` in its `package.json`. ncc auto-discovers `tsconfig.json` in the package directory (not `tsconfig.pkg.json` like the other packages); `declaration: false` keeps the bundles from emitting stray `.d.ts` files. The `ts` script runs real `tsc --noEmit`.

**Dependency direction.** Internal deps use `workspace:*`. Currently `abonnement-js` depends on `array.utils`. Keep the graph acyclic — `pnpm run circularity:check` (madge) is part of `pre-commit` and will fail the commit on cycles.

## Lint / formatting

- ESLint 10 flat config (`eslint.config.mjs`) extends `typescript-eslint` recommended + `eslint-config-prettier`, with `eslint-plugin-import-x` for import rules. The rules formerly supplied by `eslint-config-airbnb-typescript/base` are inlined explicitly (airbnb-base itself was never in effect). Notable rule: `"arrow-body-style": ["error", "as-needed"]` — don't wrap single-expression arrows in braces+return.
- Prettier config in `.prettierrc.json`. Run `pnpm run prettier:write` to format `packages/**/*.{ts,tsx,js,jsx}`.
- `lint-staged` runs `eslint --fix` on staged TS/JS files.

## Pre-commit hook

`.husky/pre-commit` runs `pnpm run pre-commit`, which fails the commit if any of {`ws:ts`, `circularity:check`, `lint`, `test`, `harness:test`} fail. Don't `--no-verify` to bypass — fix the underlying issue. (Note: the `ws:commit:tag:push` and `gitCommitTagPush` helpers do use `--no-verify` *intentionally* for release commits.)

## Integration harness (`apps/*` + `harness/shared`)

End-to-end verification of the published `@hansogj/*` packages in three consumption modes. Migrated from the separate `package-test-utils` repo — workspace-linked, not registry-installed (the tradeoff: packaging bugs in `files`/`main`/`exports` won't be caught here, only by an actual `pnpm publish`).

- `apps/web-cs` — CommonJS `require()` consumer (port **4114**), jest + jsdom.
- `apps/web-ts` — TypeScript/ESM `import` consumer (port **3113**), jest + jsdom + ts-loader.
- `apps/web-js` — plain `<script>` tag consumer (port **2112**), no bundler/jest. Its `build` script copies `node_modules/@hansogj` and `shared` into `dist/`, then runs `scripts/inject-deps.cjs` to substitute `<%= dependencies %>` in the HTML with the contents of `harness/shared/src/deps.json` (mirrors what HtmlWebpackPlugin does for web-cs/ts).
- `harness/shared` — workspace-local lib imported as `require('shared')`. Exports `verify`, `suite`, `html`, `dependencies`, `versions`, plus `webpack.common.config.js` that the apps' webpack configs extend.
- `harness/e2e` — Playwright test suite (`pnpm run harness:e2e`) that spins up the three http-servers via Playwright's `webServer` config and asserts: `<h1>` per server, the four-item dependency list rendered as `name@vVERSION` from `deps.json`, expected number of `<pre.success>` entries, no `<pre.error>` anywhere. Catches build-time gotchas the unit tests miss — most notably the tree-shaking-vs-polyfill class that hit during the array.utils modernization.
- `harness/docker/` — Dockerfile + docker-compose for running all three apps in containers.

**Versions are a single source of truth.** `harness/shared/scripts/build-deps.js` reads `packages/<pkg>/package.json` for the three workspace packages plus `node_modules/@hansogj/maybe/package.json`, and writes `harness/shared/src/deps.json`. Both `shared/src/index.js` (the `versions` field) and `shared/webpack.common.config.js` (HtmlWebpackPlugin parameters) consume this file. Regenerate via `pnpm --filter shared build`; it also runs automatically on `pnpm i` via the `prepare` script.

Common commands:

```bash
pnpm run harness:build      # builds shared + all three apps
pnpm run harness:test       # jest in web-cs + web-ts (web-js has no tests)
pnpm web-ts serve           # http://localhost:3113 (alias for `pnpm --filter web-ts serve`)
pnpm web-cs serve           # http://localhost:4114
pnpm web-js start           # http://localhost:2112  (needs `pnpm web-js build` first)

# Docker — tear down any existing instance first so stale containers/images don't linger
docker compose -f harness/docker/docker-compose.yml down && \
  docker compose -f harness/docker/docker-compose.yml up
```

**`@hansogj/maybe`** is still installed from the npm registry (its repo hasn't been folded in). If you bump it, do so in the root `dependencies` block — the deps generator picks it up from `node_modules`.

**When adding a new `packages/*` workspace package** that the harness should verify: add it to `workspacePackages` in `harness/shared/scripts/build-deps.js`, and update the consumer code in `apps/web-{cs,ts,js}/src/run.{js,ts}` plus the hardcoded list in `apps/web-js/index.html`.
