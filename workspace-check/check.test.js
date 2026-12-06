import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseCheckArgs, workspaceCheck } from './check.js'
import { workspaceDirs } from './inputs.js'

const TSCONFIG = JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler', noEmit: true }, include: ['src'] })

/** @param {string} root @param {Record<string, string>} files */
function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

const workspace = (name) => ({
  [`packages/${name}/package.json`]: JSON.stringify({ name, scripts: { check: 'true' } }),
  [`packages/${name}/tsconfig.json`]: TSCONFIG,
})

describe('workspace-check', () => {
  /** @type {string} */
  let root
  /** @type {string[]} */
  let ran
  /** @type {Set<string>} */
  let failing

  const check = (extraUnits = []) => {
    ran = []
    return workspaceCheck({
      root,
      task: 'check',
      extraUnits,
      useCache: true,
      concurrency: 2,
      log: () => {},
      run: async (name) => { ran.push(name); return { status: failing.has(name) ? 1 : 0, output: '' } },
    })
  }

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'workspace-check-'))
    failing = new Set()
    write(root, {
      'package.json': JSON.stringify({ private: true, workspaces: ['packages/*'] }),
      '.gitignore': 'node_modules\n',
      ...workspace('a'),
      ...workspace('b'),
      ...workspace('c'),
      'packages/a/src/index.ts': "export { b } from '../../b/src/index'\n",
      'packages/b/src/index.ts': 'export const b = 1\n',
      'packages/c/src/index.ts': 'export const c = 1\n',
      'data/seed.sql': 'CREATE TABLE t (id INTEGER);\n',
    })
    execFileSync('git', ['init', '-q'], { cwd: root })
  })

  after(() => rmSync(root, { recursive: true, force: true }))

  it('runs every workspace first, then skips them while nothing changed', async () => {
    await check()
    assert.deepEqual(ran.sort(), ['packages/a', 'packages/b', 'packages/c'])
    const { skipped } = await check()
    assert.deepEqual(ran, [])
    assert.equal(skipped.length, 3)
  })

  it('re-runs a changed workspace and every workspace that imports it', async () => {
    write(root, { 'packages/b/src/index.ts': 'export const b = 2\n' })
    await check()
    assert.deepEqual(ran.sort(), ['packages/a', 'packages/b'])
  })

  it('re-runs on a change to a unit named with --with, which no import reaches', async () => {
    await check(['data'])
    assert.deepEqual(ran.sort(), ['packages/a', 'packages/b', 'packages/c'])
    await check(['data'])
    assert.deepEqual(ran, [])
    write(root, { 'data/seed.sql': 'CREATE TABLE t (id INTEGER, name TEXT);\n' })
    await check(['data'])
    assert.deepEqual(ran.sort(), ['packages/a', 'packages/b', 'packages/c'])
  })

  it('runs a failed workspace again next time', async () => {
    write(root, { 'packages/c/src/index.ts': 'export const c = 2\n' })
    failing.add('packages/c')
    const { outcomes } = await check(['data'])
    assert.deepEqual(outcomes.map((o) => [o.workspace, o.ok]), [['packages/c', false]])
    failing.clear()
    await check(['data'])
    assert.deepEqual(ran, ['packages/c'])
  })

  it('reads pnpm-workspace.yaml when package.json lists no workspaces', () => {
    const pnpmRoot = mkdtempSync(join(tmpdir(), 'workspace-check-pnpm-'))
    try {
      write(pnpmRoot, {
        'package.json': JSON.stringify({ private: true }),
        'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n  - \"!packages/skip\"\nonlyBuiltDependencies:\n  - esbuild\n",
        'packages/portal/package.json': '{}',
        'packages/mcp/package.json': '{}',
      })
      assert.deepEqual(workspaceDirs(pnpmRoot), ['packages/mcp', 'packages/portal'])
    } finally {
      rmSync(pnpmRoot, { recursive: true, force: true })
    }
  })
})

describe('parseCheckArgs', () => {
  it('takes the script, the --with units and --no-cache', () => {
    assert.deepEqual(parseCheckArgs(['test', '--with', 'migrations/', '--with', 'fixtures'], {}), { task: 'test', extraUnits: ['fixtures', 'migrations'], useCache: true })
    assert.equal(parseCheckArgs(['lint', '--no-cache'], {})?.useCache, false)
    assert.equal(parseCheckArgs(['lint'], { WORKSPACE_CHECK_CACHE: '0' })?.useCache, false)
    assert.equal(parseCheckArgs([], {}), undefined)
  })
})
