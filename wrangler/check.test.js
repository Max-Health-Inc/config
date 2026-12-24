import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkWrangler, configWarnings, hasCustomBuild, parseCheckArgs, sourceConfig } from './check.js'

const MISPLACED = [
  ' ⛅️ wrangler 4.145.0',
  '\u001b[33m▲ \u001b[43;33m[\u001b[43;30mWARNING\u001b[43;33m]\u001b[0m \u001b[1mProcessing wrangler.toml configuration:\u001b[0m',
  '',
  '    - "env.beta" environment configuration',
  '      - Unexpected fields found in env.beta.analytics_engine_datasets[0] field: "MAXHEALTH_ISSUER"',
  '',
  '',
  'Total Upload: 812.40 KiB / gzip: 160.11 KiB',
].join('\n')

describe('wrangler-check', () => {
  it('finds the configuration warning wrangler deploys through', () => {
    const block = configWarnings(MISPLACED)
    assert.ok(block?.includes('Unexpected fields found in env.beta.analytics_engine_datasets[0]'))
    assert.ok(!block?.includes('Total Upload'))
  })

  it('passes a clean dry run', () => {
    assert.equal(configWarnings(' ⛅️ wrangler 4.145.0\nTotal Upload: 812.40 KiB\n--dry-run: exiting now.'), null)
  })

  it('fails each environment on a warning or a bundling error, and names it', async () => {
    const outputs = { '': { status: 0, output: 'Total Upload: 1 KiB' }, beta: { status: 0, output: MISPLACED }, prod: { status: 1, output: 'X [ERROR] Could not resolve "@max-health-inc/types/company"' } }
    const results = await checkWrangler({ envs: ['', 'beta', 'prod'], run: (args) => outputs[args.includes('--env') ? args[args.indexOf('--env') + 1] : ''] })
    assert.deepEqual(results.map((r) => [r.env, r.ok]), [['', true], ['beta', false], ['prod', false]])
    assert.match(results[2].problem ?? '', /Could not resolve/)
  })

  it('fails an environment whose Worker is over the size limit, or whose size is unknown', async () => {
    const sizes = { '': 'Total Upload: 812.40 KiB / gzip: 160.11 KiB', beta: 'Total Upload: 812.41 KiB / gzip: 160.11 KiB', prod: '' }
    const run = (args) => ({ status: 0, output: sizes[args.includes('--env') ? args[args.indexOf('--env') + 1] : ''] })
    const limited = await checkWrangler({ envs: ['', 'beta', 'prod'], maxUpload: 812.4, run })
    assert.deepEqual(limited.map((r) => [r.ok, r.uploadKiB]), [[true, 812.4], [false, 812.41], [false, undefined]])
    assert.ok((await checkWrangler({ envs: ['', 'beta', 'prod'], run })).every((r) => r.ok))
  })

  it('names a bundled file that one wide character makes twice as large in memory', async () => {
    const run = (args) => {
      const outdir = args[args.indexOf('--outdir') + 1]
      writeFileSync(join(outdir, 'index.js'), args.includes('beta') ? 'const quote = /[\u2019]/' : 'const quote = /[\\u2019]/, size = "m\u00b2"')
      writeFileSync(join(outdir, 'index.js.map'), '\u2019')
      return { status: 0, output: '' }
    }
    const [top, beta] = await checkWrangler({ envs: ['', 'beta'], oneByte: true, run })
    assert.equal(top.ok, true)
    assert.match(beta.problem ?? '', /^index\.js has U\+2019/)
    assert.ok((await checkWrangler({ envs: ['beta'], run })).every((r) => r.ok))
  })

  it('runs every environment at once and keeps the order they were named in', async () => {
    const started = []
    const release = []
    const pending = checkWrangler({ envs: ['', 'beta', 'prod'], run: (args) => {
      started.push(args.includes('--env') ? args[args.indexOf('--env') + 1] : '')
      return new Promise((resolve) => release.push(() => resolve({ status: 0, output: '' })))
    } })
    assert.deepEqual(started, ['', 'beta', 'prod'])
    release.reverse().forEach((done) => done())
    assert.deepEqual((await pending).map((r) => r.env), ['', 'beta', 'prod'])
  })

  it('runs the environments one after another when the config has its own build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wrangler-check-test-'))
    writeFileSync(join(dir, 'wrangler.jsonc'), '{ "build": { "command": "vite build" } }')
    let active = 0
    let most = 0
    const order = []
    try {
      const results = await checkWrangler({ envs: ['', 'beta', 'prod'], cwd: dir, run: async (args) => {
        most = Math.max(most, ++active)
        order.push(args.includes('--env') ? args[args.indexOf('--env') + 1] : '')
        await new Promise((resolve) => setImmediate(resolve))
        active--
        return { status: 0, output: '' }
      } })
      assert.equal(most, 1)
      assert.deepEqual(order, ['', 'beta', 'prod'])
      assert.deepEqual(results.map((r) => [r.env, r.ok]), [['', true], ['beta', true], ['prod', true]])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('finds a custom build in either config format, at the top level or in an environment', () => {
    const builds = ['[build]\ncommand = "vite build"', '[env.beta.build]\ncommand = "vite build"', 'build = { command = "vite build" }', 'build.command = "vite build"', '{ "build": { "command": "vite build" } }']
    assert.deepEqual(builds.map(hasCustomBuild), builds.map(() => true))
    const plain = ['name = "app"\nmain = "build/index.js"', '[vars]\nBUILD = "1"', '{ "main": "build/index.js", "assets": { "directory": "build" } }']
    assert.deepEqual(plain.map(hasCustomBuild), plain.map(() => false))
  })

  it('checks every environment named, the top level included', () => {
    assert.deepEqual(parseCheckArgs(['top', 'beta']), { envs: ['', 'beta'], wranglerArgs: [] })
    assert.deepEqual(parseCheckArgs(['--config', 'w.toml', 'top', 'beta']), { envs: ['', 'beta'], config: 'w.toml', wranglerArgs: [] })
    assert.deepEqual(parseCheckArgs(['beta', '--config', 'w.toml']), { envs: ['beta'], config: 'w.toml', wranglerArgs: [] })
    assert.deepEqual(parseCheckArgs(['--max-upload', '2048', 'top', 'beta']), { envs: ['', 'beta'], maxUpload: 2048, wranglerArgs: [] })
    assert.deepEqual(parseCheckArgs(['--one-byte', 'top', 'beta']), { envs: ['', 'beta'], oneByte: true, wranglerArgs: [] })
    assert.throws(() => parseCheckArgs(['--max-upload', 'top', 'beta']), /size in KiB/)
    assert.throws(() => parseCheckArgs(['top', '--max-upload']), /needs a value/)
    assert.deepEqual(parseCheckArgs([]), { envs: [''], wranglerArgs: [] })
  })

  it('hands everything after -- to wrangler, so a Vite-built or container Worker can still be checked', async () => {
    assert.deepEqual(parseCheckArgs(['top', 'beta', '--', '--no-bundle']), { envs: ['', 'beta'], wranglerArgs: ['--no-bundle'] })
    const seen = []
    await checkWrangler({ envs: ['beta'], config: 'wrangler.jsonc', wranglerArgs: ['--containers-rollout=none'], run: (args) => { seen.push(args); return { status: 0, output: '' } } })
    assert.deepEqual(seen[0].slice(-5), ['--config', 'wrangler.jsonc', '--env', 'beta', '--containers-rollout=none'])
  })

  it("names the project's own config, so a Vite build redirect cannot stand in for it", () => {
    const present = new Set([join('/app', 'wrangler.jsonc'), join('/app', 'wrangler.toml')])
    assert.equal(sourceConfig('/app', (path) => present.has(path)), 'wrangler.jsonc')
    assert.equal(sourceConfig('/none', () => false), undefined)
  })
})
