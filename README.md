# @max-health-inc/config

Shared configuration presets for Max Health repositories.  
Aligned with latest Vite template (ES2023, erasableSyntaxOnly, flat ESLint config with recommended presets).

## Install

Published to GitHub Packages. Add the registry mapping once per consuming repo (`.npmrc`):

```ini
@max-health-inc:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```bash
npm install --save-dev @max-health-inc/config
```

`NODE_AUTH_TOKEN` needs `read:packages`. In CI it is the `GH_PACKAGES_TOKEN` secret;
locally, `gh auth token` works.

### What each preset needs you to install

Only the four packages both ESLint presets import are declared as `peerDependencies`, so npm
installs those and nothing else. Everything a single subpath needs is listed below instead,
because `peerDependencies` apply to the whole package: declaring them made every consumer
install them. A Cloudflare Worker using only `eslint/node` was pulling in Vite, the React
plugin, both React ESLint plugins and Tailwind's Vite plugin (~77 dev packages, `@babel` tree
included) for nothing. The React plugins were later declared as *optional* peers, but GitHub
Packages drops `peerDependenciesMeta` from the metadata it serves, so npm installed them (and
`@swc/core`) for every consumer again. The `vite` preset now resolves its React plugin from
your project, so it needs no peer declaration at all.

| Preset | Install alongside it |
|--------|----------------------|
| `eslint/node`, `eslint/react`, `eslint/rules` | `eslint`, `@eslint/js`, `globals`, `typescript-eslint` — **declared as peers**, installed for you |
| `eslint/react` (additionally) | `eslint-plugin-react-hooks` (>=5), `eslint-plugin-react-refresh` (>=0.4) |
| `eslint/react` with `a11y` | `eslint-plugin-jsx-a11y-x` (>=0.2) |
| `oxlint/type-aware*.json` | `oxlint` (>=1.95), `oxlint-tsgolint` (>=7), install them yourself: not peers, since GitHub Packages drops `peerDependenciesMeta` |
| `vite` | `vite`, plus `@vitejs/plugin-react` (>=6) **or** `@vitejs/plugin-react-swc` (>=4), resolved from your project's own dependencies. The preset uses `plugin-react` when installed, else the SWC plugin, and otherwise fails naming both |
| `vite/mcp-app` | `vite` and `vite-plugin-singlefile` (>=2.3), resolved from your project's own dependencies. `freshness` and the other manifest helpers need neither |
| `vitest` | `vitest` (>=2); `workspaceTestConfig` needs `vitest` (>=5) |
| `tsconfig/*` | nothing (`tsconfig/worker.json` wants `@cloudflare/workers-types`) |
| `tsconfig/test-bun.json` | `@types/bun` (supplies `bun-types/test`) |
| `tsgo` | nothing: TypeScript 7's platform binary is an optional dependency of this package (see [tsgo](#tsgo)) |

A React app on Vite already has every one of these in its own `devDependencies`, so this
is a no-op there. If one is missing the preset fails at import with a plain
module-not-found naming the package.

`@tailwindcss/vite` is not in the table because nothing here imports it: pass it in
yourself via `createViteConfig({ plugins: [tailwindcss()] })` as shown below. It was
declared as a peer purely by mistake.

## Usage

### TypeScript

**tsconfig.app.json:**
```json
{
  "extends": "@max-health-inc/config/tsconfig/app.json",
  "compilerOptions": {
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"]
}
```

> Note: `types: ["vite/client"]` is included — no `vite-env.d.ts` file needed!

**tsconfig.node.json:**
```json
{
  "extends": "@max-health-inc/config/tsconfig/node.json",
  "include": ["vite.config.ts"]
}
```

**tsconfig.json (Cloudflare Worker):**
```json
{
  "extends": "@max-health-inc/config/tsconfig/worker.json",
  "include": ["src/**/*.ts", "tests/**/*.ts"]
}
```

> Uses `@cloudflare/workers-types` (no DOM libs). Add `@cloudflare/workers-types` to the worker's devDependencies.

**tsconfig.json (published library):**
```json
{
  "extends": "@max-health-inc/config/tsconfig/library.json",
  "compilerOptions": { "types": ["@cloudflare/workers-types"] },
  "include": ["src", "test"]
}
```

**tsconfig.build.json (its emit):**
```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "outDir": "dist", "rootDir": "src" },
  "include": ["src"]
}
```

> For a package compiled by `tsc` and consumed as `.js` + `.d.ts`, so no `erasableSyntaxOnly` or `allowImportingTsExtensions`. `types` stays with the package (`@cloudflare/workers-types`, `node`, or `[]`), and so do `outDir`/`rootDir`, which resolve against the file that sets them.

**tsconfig.json (root):**
```json
{
  "files": [],
  "references": [
    { "path": "./tsconfig.app.json" },
    { "path": "./tsconfig.node.json" }
  ]
}
```

#### Typechecking tests

Test files are not in `tsconfig.app.json` (`include: ["src"]`), so `tsc -b` never sees
them. A test file that does not compile still runs and still passes, which is how fixtures
end up asserting against resources their own types would reject.

Add a third project. Compose your environment config with the runner preset — `extends`
takes an array, later entries win:

**tsconfig.test.json (bun):**
```json
{
  "extends": ["./tsconfig.app.json", "@max-health-inc/config/tsconfig/test-bun.json"],
  "include": ["test"]
}
```

**tsconfig.test.json (vitest):**
```json
{
  "extends": ["./tsconfig.app.json", "@max-health-inc/config/tsconfig/test-vitest.json"],
  "include": ["test"]
}
```

Then reference it from the root config so `tsc -b` builds it:

```json
{ "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.test.json" }] }
```

`test-bun.json` pulls the `bun:test` declaration through `files`, NOT through `types`, for
two reasons worth knowing before you reach for `types: ["bun"]` yourself:

- `types` replaces the inherited array rather than adding to it, so setting it drops the
  environment's own types and `import.meta.env` stops resolving.
- Bun's full globals declare a `fetch` NAMESPACE carrying `preconnect`, so `typeof fetch`
  becomes function-plus-property and ordinary browser fetch functions no longer satisfy
  it. Browser code under test then reports errors that do not exist where it ships.

Because `types` is left alone, one preset works for app, node and worker projects alike.
Tests that use Node globals (`Buffer`, `fs`) add `"types": ["node", "vite/client"]` to
their own test config — the preset does not guess an environment.

### ESLint

**eslint.config.js (React):**
```js
import { createReactConfig } from '@max-health-inc/config/eslint/react'
import { fileURLToPath } from 'url'
import path from 'path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default createReactConfig({ tsconfigRootDir: __dirname })
```

**With accessibility rules (React):**
```js
import jsxA11y from 'eslint-plugin-jsx-a11y-x'

export default createReactConfig({ tsconfigRootDir: __dirname, a11y: jsxA11y })
```
Turns on the plugin's recommended set, with the shared-ui `Label`, `Input`, `Textarea`,
`NativeSelect` and `Button` linted as the elements they render and the Radix controls
(`SelectTrigger`, `Checkbox`, `Switch`) accepted as label targets. `eslint-plugin-jsx-a11y-x`
is the eslint-community fork; the original `eslint-plugin-jsx-a11y` does not support ESLint 10.
Passed in rather than imported so a repo that does not opt in never needs it installed.

**eslint.config.js (Node.js):**
```js
import { createNodeConfig } from '@max-health-inc/config/eslint/node'
import { fileURLToPath } from 'url'
import path from 'path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default createNodeConfig({ tsconfigRootDir: __dirname })
```

**With security rules (backend/workers):**
```js
export default createNodeConfig({
  tsconfigRootDir: __dirname,
  security: true,
})
```

**With strict rules (no non-null assertions or empty object types, object shorthand, template literals):**
```js
export default createNodeConfig({
  tsconfigRootDir: __dirname,
  strict: true,
})
```

**With server-side JSX (Hono JSX `.tsx` pages):**
```js
export default createNodeConfig({
  tsconfigRootDir: __dirname,
  files: ['**/*.{ts,tsx}'],
})
```

**Without type-checked rules (faster linting):**
```js
export default createNodeConfig({
  tsconfigRootDir: __dirname,
  typeChecked: false,
})
```

**Type-checked rules on Oxlint (much faster):**

typescript-eslint type-checks with the JavaScript TypeScript 6 compiler, so the type-checked
rules cost about as much as a full `tsc` run, once per tsconfig the files belong to. Oxlint's
tsgolint runs the same rules on TypeScript 7. `oxlint/type-aware.json` is generated from
`typeCheckedRules` (`npm run generate`; a test fails when it is stale), and
`oxlint/type-aware-bun.json` adds the `bunTestRules` relaxations for `test/**` and `*.test.*`.

```sh
npm i -D oxlint oxlint-tsgolint
```

`.oxlintrc.json`:
```json
{ "extends": ["./node_modules/@max-health-inc/config/oxlint/type-aware.json"] }
```

```js
export default createNodeConfig({
  tsconfigRootDir: __dirname,
  typeChecked: false,
  tests: true,
})
```

```json
"lint": "oxlint --type-aware --deny-warnings src/ test/ && eslint --cache --cache-strategy content --cache-location .cache/eslint/ src/ test/"
```

Oxlint finds the nearest tsconfig per file, so tests and app code get their own projects
without `testTsconfig`. With `typeChecked: false` the presets build no TypeScript program at
all, also for tests that name a `testTsconfig`. Keep the cache outside `node_modules` (which
`npm ci` deletes) and on the `content` strategy (checkouts reset file timestamps). Measured on
a 700-file Worker repo: cold lint 84 s down to 17 s, warm 5.5 s.

**Linting test files (opt-in):**
```js
export default createReactConfig({
  tsconfigRootDir: __dirname,
  tests: true,
  // Optional: also run the type-checked rules over tests. Needs a test project
  // (see "Typechecking tests" above) because type-aware linting throws on files
  // the named tsconfig excludes.
  testTsconfig: './tsconfig.test.json',
})
```

Tests under `bun test` with type-checked rules also pass `testRunner: 'bun'`. bun-types
declares `expect(p).rejects`/`.resolves` matchers as returning `void` although they return
promises that must be awaited, and `mock.module` as `void | Promise<void>`; the option turns
off `await-thenable` for tests and treats `mock.module` as a known-safe call
(`bunTestRules` in `eslint/rules`).

Without this, `test/**` is linted by nothing: the factory covers `src/**` and
`vite.config.ts` only. Expect a backlog the first time you switch it on — unused imports
and stray `any`s accumulate in files no rule has ever read.

### Vite

**vite.config.ts:**
```ts
import { createViteConfig } from '@max-health-inc/config/vite'
import tailwindcss from '@tailwindcss/vite'

export default createViteConfig({
  port: 5175,
  plugins: [tailwindcss()],
})
```

### MCP App widgets (`vite/mcp-app`)

An MCP App is one HTML document a server hands to the host as a `text/html;profile=mcp-app`
resource. `mcpAppConfig` builds the app in `root` into a single self-contained `index.html`
with `vite-plugin-singlefile`, as the `modelcontextprotocol/ext-apps` examples do, and writes
`inputs.json` beside it: every project file the build read, plus `extraInputs`, with a SHA-256
over their contents. That hash replaces `%MCP_APP_BUILD%` in `index.html`, so the page and the
server can name the build they carry.

**viewer/vite.config.ts:**
```ts
import { join } from 'node:path'
import { defineConfig } from 'vite'
import { mcpAppConfig } from '@max-health-inc/config/vite/mcp-app'

export default defineConfig(mcpAppConfig({
  root: import.meta.dirname,
  projectRoot: join(import.meta.dirname, '..'),
  outDir: join(import.meta.dirname, 'dist'),
  extraInputs: ['package-lock.json', 'viewer/vite.config.ts', 'viewer/index.html'],
}))
```

```html
<meta name="mcp-app-build" content="%MCP_APP_BUILD%" />
```

`freshness(projectRoot, outDir)` hashes the listed files again and answers `fresh`, `stale`
(an input changed) or `missing` (no bundle, or an unreadable manifest). A build script can skip
an unchanged bundle with it and a test can fail on a stale committed one; it only reads files,
so it loads neither Vite nor the plugin:

```ts
import { join } from 'node:path'
import { freshness } from '@max-health-inc/config/vite/mcp-app'

const root = join(import.meta.dirname, '..')
if (freshness(root, join(root, 'viewer', 'dist')) !== 'fresh') throw new Error('run the viewer build')
```

Dependencies under `node_modules` are not listed one by one: put your lockfile in
`extraInputs` so an upgrade marks the bundle stale. `plugins` run before the single-file
plugin, `singleFile` is merged over `{ removeViteModuleLoader: true }` and `build` over the
preset's build options (minified, no sourcemap, `es2022`, empty `outDir`).

### Vitest

**vitest.config.ts** — a leaf package needs only its test globs:
```ts
import { createVitestConfig } from '@max-health-inc/config/vitest'

export default createVitestConfig()
```

A repo root that publishes coverage and CI reports opts into both:
```ts
import { createVitestConfig } from '@max-health-inc/config/vitest'

export default createVitestConfig({
  include: ['src/test/**/*.test.{ts,js}'],
  exclude: ['**/pipelineParity.test.ts'],
  setupFiles: ['src/test/setup.ts'],
  fileParallelism: false,       // sequential — avoids cache/file races on Windows
  coverage: true,               // v8 → test/coverage
  reports: true,                // html + junit + default → test/
})
```

A workspace of a monorepo, or any app that tests Worker code in Node, uses `workspaceTestConfig` instead:
```ts
import { workspaceTestConfig } from '@max-health-inc/config/vitest'

export default workspaceTestConfig(import.meta.dirname, { test: { include: ['src/**/*.test.ts'] } })
```

Test files share one module registry, so the app is not imported again for every file. Files that
call `vi.mock` or `vi.doMock` run in a second, isolated project, because a mock cannot replace a
module another file already loaded. `cloudflare:sockets` resolves to a stub that throws when called,
and `@max-network/worker-utils` is inlined so its IMAP and SMTP modules load in Node. The second
argument is merged over all of it with Vitest's `mergeConfig`.

`coverage` and `reports` are opt-in: a leaf package running `vitest run` should not
have to name an html/junit destination, and repos that do publish them get one
layout instead of re-deriving it. Pass an object to either for overrides, and
`test` as a last-resort escape hatch for keys the preset does not model.

The HTML report lands in `test/html/index.html` on vitest 4 and 5 alike. Vitest 5 ignores
`outputFile.html` and writes to `.vitest/` unless the reporter is given an `outputDir`, so the
preset passes the html reporter both options (`['html', { outputFile, outputDir }]`) and each
major reads its own. The junit path stays in `outputFile`, which both majors honour.

### Release version and changelog (web apps)

`@max-health-inc/config/vite/release` reads git at build time and gives an app the version it
carries and the changelog its users see. Pass the result to Vite's `define`:

```ts
import { releaseDefines } from '@max-health-inc/config/vite/release'

export default defineConfig({
  define: releaseDefines(import.meta.dirname, process.env),
})
```

- **Version.** Every production deploy is a release: the latest `vX.Y.Z` tag with its patch
  bumped, or `package.json` when it was set ahead for a minor or major bump. Builds name their
  exact commit: `0.1.0+202610010957.3d19d83` in production, `0.1.1-beta.202610011142.abc1234`
  on beta, `…-dev…` locally. The channel comes from `VITE_RELEASE_CHANNEL` (`RELEASE`, `beta`),
  else the branch (`main`, `test`). A production build of a test → main merge that changed
  nothing names the promoted commit, so production visibly runs what beta ran.
- **Changelog.** Per release tag, the `feat` / `fix` / `perf` subjects (Conventional Commits)
  since the previous tag, plus a pre-release section on beta. Chores, CI, tests, merges and
  release automation are left out. `__APP_CHANGELOG__` is a JSON `ChangelogRelease[]`.
- **Tagging.** The deploy job tags what it shipped; nothing is committed back:
  ```yaml
  - run: |
      VERSION=$(npx release-version)
      git tag "v$VERSION" "$GITHUB_SHA" && git push origin "v$VERSION"
  ```
  Check out with `fetch-depth: 0` so tags and the merge's second parent are there.
- **Workers.** `build-version` prints the build version of the package in the working directory
  for `wrangler deploy --define "__APP_VERSION__:\"$(npx --no-install build-version)\""`, with the
  channel read from `VITE_RELEASE_CHANNEL` or the branch, like `releaseDefines`.
- **Runtime.** `@max-health-inc/config/vite/build-info` reads the defines in app code:
  `appVersion()` is `__APP_VERSION__`, or `dev` when it is absent or empty; `appChangelog()` is
  `__APP_CHANGELOG__`, or `[]`. Bundlers apply `define` to dependencies too (esbuild, so
  `wrangler deploy --define` and Vite), so no app declares the globals itself.

## What's included

| Config | Key settings |
|--------|-------------|
| `tsconfig/app.json` | ES2023, bundler resolution, strict, react-jsx, verbatimModuleSyntax, erasableSyntaxOnly, noUncheckedIndexedAccess, exactOptionalPropertyTypes, `types: ["vite/client"]` |
| `tsconfig/node.json` | ES2023, bundler resolution, strict, erasableSyntaxOnly, noUncheckedIndexedAccess, exactOptionalPropertyTypes, `types: ["node"]` |
| `tsconfig/worker.json` | ES2023, bundler resolution, strict, erasableSyntaxOnly, noUncheckedIndexedAccess, exactOptionalPropertyTypes, `types: ["@cloudflare/workers-types"]` (no DOM) |
| `tsconfig/library.json` | ES2022 target, ES2023 lib, bundler resolution, strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitOverride, declaration; no `types` |
| `eslint/react` | typescript-eslint recommended + reactHooks + reactRefresh + type-checked rules + consistent-type-imports |
| `eslint/node` | typescript-eslint recommended + type-checked rules + consistent-type-imports |
| `vite` | `@vitejs/plugin-react` (Oxc via Rolldown, no Babel) or, for an SWC-only app, `@vitejs/plugin-react-swc`; `@` alias, VITE_PROXY_BASE/VITE_BASE env support |
| `vite/mcp-app` | Single-file MCP App build via `vite-plugin-singlefile`, an input manifest with a content hash as build id, and a `freshness` check |
| `vitest` | `src/**/*.test.ts` discovery, build-artifact excludes, opt-in v8 coverage and html/junit reports; `workspaceTestConfig`: a shared module registry with mocking files isolated, and a `cloudflare:sockets` stub |
| `tsconfig/test-bun.json`, `tsconfig/test-vitest.json` | Test projects, so `tsc -b` covers test files without a runner's globals overriding the environment's |
| `doccheck` | CLI: badge/link rot, doc examples that must compile, API-docs coverage |
| `tsgo` | CLI: TypeScript 7's native compiler beside a root TypeScript 6 |
| `run-parallel` | CLI: package scripts at once, each one's output printed whole |
| `wrangler-check` | CLI: dry-run deploy of every Worker environment, failing on config warnings |
| `workspace-check` | CLI: a script in every workspace, skipping those whose inputs are unchanged since a passing run |

## doccheck

Docs rot without ever failing a build. `doccheck` makes three kinds of rot fail
one. It ships as a `bin`, has no runtime dependencies, and shells out to the
repo's own `tsc`, so it drags nothing into a consumer that does not run it.

```bash
npx doccheck badges     # badges resolve, version badge matches package.json
npx doccheck examples   # fenced ts/tsx examples compile against the real packages
npx doccheck coverage   # how much of the published API the docs name
npx doccheck all
```

Configure with a `doccheck` key in the repo's `package.json`:

```json
{
  "doccheck": {
    "workspace": "frontend/ui",
    "skipSegments": ["lib"],
    "skipPrefixes": ["backend/public"],
    "minCoverage": 8
  }
}
```

| Option | Default | Description |
|--------|---------|-------------|
| `workspace` | `"."` | Directory the examples are compiled from |
| `skipSegments` | see below | Extra path segments to ignore |
| `skipPrefixes` | `[]` | Extra repo-relative prefixes to ignore |
| `minCoverage` | `null` | Coverage floor; use as a ratchet |
| `inject` | `{}` | Modules in scope in every example, mapped to the file their exports are read from |

`node_modules`, `dist`, `build`, `coverage`, `.git`, `.doccheck`, `.next`, `out`
and `vendor` are always skipped.

**`workspace` is the setting that matters.** The examples have to be compiled
from a directory their own imports resolve from. Compiling somewhere else and
bridging with tsconfig `paths` looks equivalent and is not: it breaks React's
own types, so `React.ComponentProps<"button">` quietly loses `className` and
`children`, and every tsx example is checked against a degraded surface while
still reporting a pass. Point `workspace` at the app that has the UI packages
installed.

### What each command checks

`badges` — a hardcoded version badge that disagrees with `package.json` (prefer
a dynamic `img.shields.io/github/v/release` endpoint, which cannot drift), an
Actions badge naming a workflow that is not on disk or pointing at another
repository, a badge with no alt text, an anchor matching no heading, and an
in-repo link resolving to nothing. Links follow VitePress conventions, so
extensionless targets and root-absolute site routes are not false positives. A
page can declare `<!-- linkcheck: external /prefix/ -->` for paths injected at
deploy time; only the prefixes it names are excused.

`examples` — every fenced `ts`/`tsx` block is compiled. Blocks are fragments, so
three kinds of noise resolve from the compiler's own diagnostics rather than by
hand: a bare `return` means the block is a function body and it is re-emitted
wrapped; a name the example never defines is declared as both a value and a
type; an illustrative import path is dropped and its bindings declared, while
imports that should resolve are checked for real. A block that is a shape sketch
rather than code opts out with `<!-- doccheck: skip — why -->`.

A library whose docs call its API without importing it lists itself under
`inject`, mapping the module specifier to the source file its export names are
read from:

```json
{
  "doccheck": {
    "inject": { "@acme/ui": "src/index.ts" }
  }
}
```

Every example then imports each of those exports it does not bind itself, so an
unimported `Text` is the library's rather than the DOM global or an `any`. The
specifier resolves from `workspace` like any other import, which for a package
naming itself means its own `exports` and therefore a build first. If it does not
resolve, the run fails instead of checking nothing.

`coverage` — walks each publishable workspace package's entry points, follows
`export *` and `export { x } from`, and matches the resulting symbols against
the prose. Deliberately coarse: naming a symbol is not explaining it. It catches
a package growing an export that nobody writes a word about.

Both `badges` and `examples` carry a **canary**: a fixture that must produce its
expected result before the real run is trusted. A checker whose parser has
silently stopped matching otherwise reports a clean pass over zero findings,
which is the one failure mode a checker must never have.

## wrangler-check

`wrangler deploy --dry-run` for each Worker environment, failing on a bundling error **or any
configuration warning**. Wrangler only warns about a misplaced key ("Unexpected fields found in
env.beta.analytics_engine_datasets[0]") or a var missing from an environment, and deploys anyway;
chess beta shipped without its sign-in config that way.

```json
{ "scripts": { "check:worker": "wrangler-check top beta" } }
```

`top` (or `""`) is the top-level config. The project's own `wrangler.json`, `.jsonc` or `.toml` is
passed with `--config` by default, so the redirect `@cloudflare/vite-plugin` leaves in
`.wrangler/deploy/` (pointing at the flattened build, where `--env` is ignored) cannot stand in for
it; `--config <file>` names another. Arguments after `--` go to wrangler: `-- --no-bundle` for a
Worker only Vite can bundle, `-- --containers-rollout=none` to skip a container image build. Run it
in CI before migrations and deploy, so a broken config fails while the database is untouched.

`--max-upload <KiB>` also fails an environment whose Worker is larger than that, uncompressed as wrangler
reports it. Set it a little above today's size, so a dependency nobody meant to ship breaks the build:

```json
{ "scripts": { "check:worker": "wrangler-check --max-upload 2048 --one-byte top beta" } }
```

`--one-byte` fails on a script or text module with a character outside Latin-1. A single one makes V8
store the whole file at two bytes per character, which counts against the Worker's 128 MB. Bundlers
escape such characters in strings but leave regular expressions as written: use `\u2019` there.

The environments run concurrently and are reported in the order named. When the config has a custom
`build` command they run one after another, because each run would write to the same output folder.
`checkWrangler` is async and resolves to one `{ env, ok, problem?, uploadKiB? }` per environment; its `run` option
may return the `{ status, output }` of a wrangler run directly or as a promise.

## tsgo

TypeScript 7's native compiler, for typechecking:

```json
{ "scripts": { "typecheck": "tsgo --noEmit && tsgo --noEmit -p test" } }
```

`tsgo` takes `tsc`'s arguments and runs TypeScript 7's native executable. The root `typescript`
stays on 6.x, because typescript-eslint loads the compiler API that 7.0 no longer ships.

This package lists TypeScript 7's per-platform packages (`@typescript/typescript-<platform>-<arch>`,
the ones `typescript@7` itself installs) as optional dependencies, so npm and bun install only the
one matching the machine: about 28 MB on disk. It does not depend on `typescript@7`. A second
`typescript` would install a `tsc` bin that can replace the root one, and under bun's isolated
linker it becomes what this package's typescript-eslint peer resolves, which then throws
"typescript-eslint does not support TS 7.0" from the ESLint presets. The platform packages carry
no bin and are not named `typescript`, so neither can happen. If the package for the platform is
missing (an unsupported platform, or optional dependencies omitted), `tsgo` exits naming it.

## run-parallel

Runs package scripts at the same time and fails if any fails:

```json
{ "scripts": { "check": "run-parallel typecheck lint test check:worker" } }
```

Each script's output is buffered and printed whole when it finishes, under a `✓ name (12.3s)` or
`✗ name` header, so parallel steps never interleave; a summary of every script and its time ends
the run. Scripts run with the package manager that started `run-parallel` (`npm run check` uses
npm, `bun run check` uses bun). It prints no `::group::` lines, since CI already wraps the gate in
one and GitHub Actions groups do not nest.

## workspace-check

Runs a script in every workspace of a monorepo that has it, and skips a workspace while nothing it
can depend on changed since a passing run:

```json
{
  "scripts": {
    "lint": "workspace-check lint",
    "typecheck": "workspace-check typecheck",
    "test": "workspace-check test --with migrations",
    "check:worker": "workspace-check check:worker"
  }
}
```

A passing run leaves a marker in `node_modules/.cache/workspace-check`. It holds a hash over every
git-visible file of the workspace and of every unit its tsconfig programs reach, where a unit is a
workspace, a top-level directory or the root's own files (`package.json`, the lockfile, shared
configs). The hash also covers the targets of relative imports, `paths` and `rootDirs`, and the
task, bun, node, platform and arch. Contents are hashed, not timestamps, so a fresh CI checkout
matches: point the shared check workflow's `cache-path` at that directory and CI skips too.

- `--with <unit>` adds a unit the script reads without importing it, such as the SQL migrations a
  test suite replays. A file no import reaches is otherwise invisible to the hash.
- `--no-cache`, or `WORKSPACE_CHECK_CACHE=0`, runs every workspace.
- `WORKSPACE_CHECK_CONCURRENCY` caps how many run at once (default: the core count, at least 4).

Workspaces come from `package.json` `workspaces` or `pnpm-workspace.yaml`. Scripts run with the
package manager that started the check, slowest first, and each one's output is printed whole.
`typescript` is a peer dependency: the inputs come from the TypeScript API.

## Vitest Options

| Option | Default | Description |
|--------|---------|-------------|
| `include` | `['src/**/*.test.ts']` | Test globs |
| `exclude` | `[]` | Merged over `node_modules/**`, `dist/**`, `out/**`, `**/coverage/**` |
| `setupFiles` | — | Files run before each test file |
| `fileParallelism` | vitest default | `false` runs test files sequentially |
| `testTimeout` / `hookTimeout` | vitest default | Timeouts in ms |
| `environment` | `node` | `node` \| `jsdom` \| `happy-dom` \| `edge-runtime` |
| `coverage` | off | `true` for v8 → `test/coverage`, or an object |
| `reports` | off | `true` for html+junit+default → `test/`, or an object |
| `viteConfig` | `{}` | Extra Vite-level config (plugins, resolve, …) |
| `test` | `{}` | Escape hatch merged last over `test` |

## ESLint Options

| Option | Default | Description |
|--------|---------|-------------|
| `tsconfigRootDir` | — | Root dir for tsconfig resolution |
| `typeChecked` | `true` | Enable `no-floating-promises`, `await-thenable`, `no-misused-promises`, the `no-unsafe-*` rules and `no-unnecessary-type-assertion` |
| `security` | `false` | Enable `no-eval`, `no-implied-eval`, `no-new-func` |
| `strict` | `false` | Enable `no-non-null-assertion`, `consistent-type-assertions` (no `as` casts; `as const` stays allowed), `no-empty-object-type`, `object-shorthand`, `prefer-template` |
| `phi` | `false` | PHI-safe logging for apps that handle health information: a call on a logger (`log`, `logger`, `*Log`) may not log an error's `.message` or `String(error)` (pass `{ err }`, written per worker-utils `setErrorDetail`), a field such as `patientId`, `name`, `email`, `body` or `prompt`, or a message built with a template from values. Source files only |
| `ignores` | `[]` | Additional ignore patterns |
| `extraRules` | `{}` | Additional rules to merge |
| `tests` | `false` | Lint test files. Opt-in: consumers pin caret ranges and CI installs with `--no-frozen-lockfile`, so linting tests by default would redden a repo on an unrelated PR |
| `testGlobs` | `test/**` + colocated `*.test.*` | Which files the test block covers |
| `testTsconfig` | — | Test tsconfig path. Set it to also get type-checked rules in tests; without it they stay off, because type-aware linting throws on files the project excludes |

## Rules included

### Base (always active)
- `@typescript-eslint/no-unused-vars` (error, ignores `_` prefix)
- `@typescript-eslint/no-explicit-any` (error)
- `@typescript-eslint/consistent-type-imports` (error, inline-type-imports)
- `@typescript-eslint/no-unused-expressions` (error)
- `eqeqeq` (error, allows `== null`)
- `no-var` (error)
- `prefer-const` (error)
- `no-console` (warn, allows warn/error/info)
- `no-debugger` (error)
- `no-duplicate-imports` (error)

### Type-checked (opt-in, default: on)
- `@typescript-eslint/no-floating-promises` (error)
- `@typescript-eslint/await-thenable` (error)
- `@typescript-eslint/no-misused-promises` (error)
- `@typescript-eslint/no-unsafe-assignment`, `no-unsafe-member-access`, `no-unsafe-argument`, `no-unsafe-call`, `no-unsafe-return` (error): an `any` from `JSON.parse` or `Response.json()` has to be parsed with a schema before typed code uses it
- `@typescript-eslint/no-unnecessary-type-assertion` (error)

### Strict (opt-in, default: off)
- `@typescript-eslint/no-non-null-assertion` (error)
- `@typescript-eslint/consistent-type-assertions` (error, `assertionStyle: 'never'`): no `as` casts; `as const` is still allowed
- `@typescript-eslint/no-empty-object-type` (error)
- `object-shorthand` (error), `prefer-template` (warn)

### Security (opt-in, default: off)
- `no-eval` (error)
- `no-implied-eval` (error)
- `no-new-func` (error)

## Migration to v5 (stricter type safety)

v5 checks types where v4 trusted them. Nothing changes until a repo moves its range to `^5`;
expect errors to fix on the first run, which is why this is a major.

- **tsconfig:** `app`, `node` and `worker` turn on `exactOptionalPropertyTypes`, as `library`
  already did. An optional property no longer accepts `undefined` unless its type says
  `| undefined`; leave the key out instead, or widen the type where `undefined` is meant.
- **Type-checked lint:** the `no-unsafe-*` rules reject using an `any`. Parse what
  `JSON.parse`, `Response.json()` or a database driver returns with a schema (Zod's
  `schema.parse`) rather than passing it on. `no-unnecessary-type-assertion` removes casts
  the types already guarantee.
- **Strict lint:** repos with `strict: true` also lose `as` casts
  (`consistent-type-assertions: never`). Replace each with a schema parse, a type guard or
  a correctly typed value; `as const` is unaffected.

## Migration to v3 (package renamed)

v3 renames the package from `@max-health/config` to **`@max-health-inc/config`** and
publishes it to GitHub Packages instead of being installed from a git URL. No config
values changed; v3.0.0 is byte-identical to v2.4.0 apart from its name.

The rename is not cosmetic: GitHub Packages resolves an npm scope to the owner that
hosts it, so a package named `@max-health/*` can never be published from the
`Max-Health-Inc` org — the registry answers `404 … does not exist under owner
"max-health"`. Matching the scope to the owner is the only way to serve it from
GitHub Packages, the same as `@max-health-inc/shared-ui` and the `@max-network/*`
packages.

In each consuming repo:

```diff
- "@max-health/config": "github:max-health-inc/config"
+ "@max-health-inc/config": "^3.0.0"
```

then update every specifier that names it — `extends` in each tsconfig, plus the
eslint / vite / vitest imports:

```diff
- "extends": "@max-health/config/tsconfig/app.json"
+ "extends": "@max-health-inc/config/tsconfig/app.json"
```

and make sure the repo's `.npmrc` maps the scope (see [Install](#install)). A stale
`@max-health/config` specifier fails at resolution, so nothing silently keeps the old
copy.

## Migration from v1

v2 enables `typeChecked` by default. If your project doesn't have a tsconfig with `project` references set up, pass `typeChecked: false`.

## Customization

All factories accept options for overrides. The tsconfig files can be extended with additional `compilerOptions`. See each file for available options.
