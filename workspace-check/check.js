import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { runScript } from '../parallel/run.js'
import { isRecord, parseInputs, Repo, workspaceDirs } from './inputs.js'

/**
 * @typedef {import('./inputs.js').Inputs} Inputs
 * @typedef {Inputs & { key: string, ms: number }} Marker
 * @typedef {{ workspace: string, ok: boolean, ms: number, output: string }} Outcome
 * @typedef {{ task: string, extraUnits: string[], useCache: boolean }} CheckArgs
 */

/**
 * `<script> [--with <unit>]... [--no-cache]`. A `--with` unit is one the script reads at run time
 * without importing it, such as the SQL migrations a test suite replays.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @returns {CheckArgs | undefined}
 */
export function parseCheckArgs(argv, env = process.env) {
  const [task] = argv
  if (!task || task.startsWith('-')) return undefined
  const extraUnits = argv.flatMap((arg, i) => (argv[i - 1] === '--with' ? [arg.replace(/\/$/, '')] : [])).sort()
  return { task, extraUnits, useCache: !argv.includes('--no-cache') && env.WORKSPACE_CHECK_CACHE !== '0' }
}

/** @param {string} task */
const cacheName = (task) => task.replaceAll(/[^\w.-]/g, '_')

/** @param {string} workspace */
const fileName = (workspace) => `${workspace.replaceAll('/', '__')}.json`

/**
 * Runs `task` in every workspace that has it, skipping a workspace whose inputs are unchanged since
 * a passing run. Slowest first, `concurrency` at a time; each workspace's output is printed whole.
 * @param {CheckArgs & {
 *   root?: string,
 *   concurrency?: number,
 *   run?: (workspace: string) => Promise<{ status: number | null, output: string }>,
 *   log?: (line: string) => void,
 * }} options
 * @returns {Promise<{ skipped: string[], outcomes: Outcome[] }>}
 */
export async function workspaceCheck({
  task,
  extraUnits,
  useCache,
  root = process.cwd(),
  concurrency = Number(process.env.WORKSPACE_CHECK_CONCURRENCY) || Math.max(4, availableParallelism()),
  run = (workspace) => runScript(task, { cwd: join(root, workspace) }),
  log = (line) => console.log(line),
}) {
  const cacheRoot = join(root, 'node_modules', '.cache', 'workspace-check')
  const cacheDir = join(cacheRoot, cacheName(task))
  const nodeVersion = spawnSync('node', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' }).stdout?.trim() ?? ''
  const salt = `${task}\n${extraUnits.join(',')}\n${process.versions.bun ?? ''}\n${nodeVersion}\n${process.platform}\n${process.arch}\n`

  /** @param {string} workspace @returns {Marker | undefined} */
  const readMarker = (workspace) => {
    const path = join(cacheDir, fileName(workspace))
    if (!existsSync(path)) return undefined
    const value = JSON.parse(readFileSync(path, 'utf8'))
    const inputs = parseInputs(value)
    return inputs && isRecord(value) && typeof value.ms === 'number' ? { ...inputs, ms: value.ms } : undefined
  }

  /** @param {string} workspace */
  const hasScript = (workspace) => {
    const manifest = JSON.parse(readFileSync(join(root, workspace, 'package.json'), 'utf8'))
    return isRecord(manifest) && isRecord(manifest.scripts) && typeof manifest.scripts[task] === 'string'
  }

  const repo = new Repo(root, workspaceDirs(root))
  const workspaces = repo.workspaces.filter(hasScript)
  /** @type {string[]} */
  const skipped = []
  /** @type {{ workspace: string, previous: Marker | undefined }[]} */
  const pending = []
  for (const workspace of workspaces) {
    const previous = useCache ? readMarker(workspace) : undefined
    if (previous && repo.key(salt, previous) === previous.key) {
      skipped.push(workspace)
      log(`${workspace} ${task}: inputs unchanged since a passing run, skipped`)
    } else {
      pending.push({ workspace, previous })
    }
  }
  pending.sort((a, b) => (b.previous?.ms ?? Infinity) - (a.previous?.ms ?? Infinity) || repo.size(b.workspace) - repo.size(a.workspace))

  const outcomes = await pool(pending, concurrency, async ({ workspace }) => {
    const cached = useCache ? repo.cachedInputs(workspace, join(cacheRoot, 'inputs')) : undefined
    const inputs = cached && { ...cached, units: [...new Set([...cached.units, ...extraUnits])].sort() }
    const key = inputs ? repo.key(salt, inputs) : undefined
    const start = performance.now()
    const { status, output } = await run(workspace)
    const outcome = { workspace, ok: status === 0, ms: Math.round(performance.now() - start), output: output.trim() }
    log(`${workspace} ${task}: ${outcome.ok ? 'passed' : `failed with exit code ${status}`} in ${(outcome.ms / 1000).toFixed(1)}s${outcome.output ? `\n${outcome.output}` : ''}`)
    if (inputs && key && outcome.ok) {
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(join(cacheDir, fileName(workspace)), JSON.stringify({ ...inputs, key, ms: outcome.ms }))
    }
    return outcome
  })
  return { skipped, outcomes }
}

/**
 * @template T, R
 * @param {T[]} items @param {number} size @param {(item: T) => Promise<R>} work
 * @returns {Promise<R[]>}
 */
async function pool(items, size, work) {
  /** @type {R[]} */
  const results = []
  let next = 0
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++]
      if (item !== undefined) results.push(await work(item))
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane))
  return results
}
