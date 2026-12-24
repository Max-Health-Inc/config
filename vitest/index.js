import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'

/** Paths that are never test sources, merged under any caller-supplied excludes. */
const BASE_EXCLUDE = ['node_modules/**', 'dist/**', 'out/**', '**/coverage/**']

/** Vitest 4 reads the HTML report's `outputFile`, vitest 5 its `outputDir`; each ignores the other. */
function htmlReporter(file) {
  return ['html', { outputFile: file, outputDir: posix.dirname(file) }]
}

/** Shared Vitest config; options and defaults are documented in index.d.ts. */
export function createVitestConfig(options = {}) {
  const {
    include = ['src/**/*.test.ts'],
    exclude = [],
    setupFiles,
    fileParallelism,
    testTimeout,
    hookTimeout,
    environment,
    coverage,
    reports,
    viteConfig = {},
    test = {},
  } = options

  /** @type {Record<string, unknown>} */
  const testConfig = {
    include,
    exclude: [...BASE_EXCLUDE, ...exclude],
  }

  // Only set keys the caller asked for — writing `undefined` would override a
  // vitest default with nothing and is not the same as leaving it alone.
  if (setupFiles !== undefined) testConfig.setupFiles = setupFiles
  if (fileParallelism !== undefined) testConfig.fileParallelism = fileParallelism
  if (testTimeout !== undefined) testConfig.testTimeout = testTimeout
  if (hookTimeout !== undefined) testConfig.hookTimeout = hookTimeout
  if (environment !== undefined) testConfig.environment = environment

  if (coverage) {
    const overrides = coverage === true ? {} : coverage
    const dir = overrides.reportsDirectory ?? 'test/coverage'
    testConfig.coverage = {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'clover'],
      ...overrides,
      reportsDirectory: dir,
    }
  }

  if (reports) {
    const overrides = reports === true ? {} : reports
    const dir = overrides.dir ?? 'test'
    const { html = `${dir}/html/index.html`, ...outputFile } = overrides.outputFile ?? {
      junit: `${dir}/test-reports/junits.xml`,
    }
    testConfig.reporters = (overrides.reporters ?? ['html', 'junit', 'default']).map((reporter) =>
      reporter === 'html' ? htmlReporter(html) : reporter,
    )
    testConfig.outputFile = outputFile
  }

  return defineConfig({
    ...viteConfig,
    test: { ...testConfig, ...test },
  })
}

/** Resolves the Workers-only `cloudflare:sockets` to a stub, so Node tests can import IMAP and SMTP modules. */
const workersSockets = {
  name: 'workers-sockets',
  enforce: 'pre',
  resolveId(id) {
    return id === 'cloudflare:sockets' ? join(import.meta.dirname, 'cloudflare-sockets.js') : null
  },
}

const MODULE_MOCK = /\bvi\.(?:do)?[mM]ock\(/
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/

/** Test files under `dir`, relative to `root` and slash-separated; node_modules and dot directories are never entered. */
function testFiles(root, dir = '') {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir ? `${dir}/${entry.name}` : entry.name
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : testFiles(root, path)
    return entry.isFile() && TEST_FILE.test(entry.name) ? [path] : []
  })
}

/** Most files share one module registry; files that mock modules run isolated, since a mock cannot replace a module another file loaded. */
function sharedModuleProjects(root) {
  const mocking = testFiles(root).filter((path) => MODULE_MOCK.test(readFileSync(join(root, path), 'utf8')))
  const shared = { extends: true, test: { name: 'shared', isolate: false, exclude: [...configDefaults.exclude, ...mocking] } }
  if (mocking.length === 0) return [shared]
  return [shared, { extends: true, test: { name: 'isolated', isolate: true, include: mocking } }]
}

/** Workspace Vitest config; behaviour is documented in index.d.ts. */
export function workspaceTestConfig(root, overrides = {}) {
  return mergeConfig(
    defineConfig({
      plugins: [workersSockets],
      test: {
        fsModuleCachePath: join(root, 'node_modules', '.vitest-cache'),
        server: { deps: { inline: [/@max-network\/worker-utils/] } },
        projects: sharedModuleProjects(root),
      },
    }),
    overrides,
  )
}
