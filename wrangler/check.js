import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ANSI = /\u001b\[[0-9;]*m/g

/** Wrangler's own lookup order for a project's config file. */
const CONFIG_FILES = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml']

const CUSTOM_BUILD = /^\s*\[(?:env\.[^\]]+\.)?build\]|^\s*build(?:\.command)?\s*=|"build"\s*:\s*\{/m

/**
 * The configuration warning block wrangler prints, or null. Wrangler reports a misplaced key
 * ("Unexpected fields found in …") or a var missing from an environment as a warning and deploys
 * anyway, so the build has to read the output to fail on it.
 * @param {string} output
 * @returns {string | null}
 */
export function configWarnings(output) {
  const text = output.replace(ANSI, '')
  const start = text.search(/WARNING\]\s*Processing .+ configuration:/)
  if (start === -1) return null
  const rest = text.slice(start)
  const end = rest.search(/\n\s*\n(?=\S)(?!\s*-)/)
  return (end === -1 ? rest : rest.slice(0, end)).trim()
}

/**
 * The uncompressed Worker size in KiB that wrangler reports, or null when it reports none.
 * @param {string} output
 * @returns {number | null}
 */
export function uploadKiB(output) {
  const size = /Total Upload:\s*([\d.]+)\s*KiB/.exec(output.replace(ANSI, ''))?.[1]
  return size === undefined ? null : Number(size)
}

/**
 * What is wrong with the size of an upload that may be at most `maxUpload` KiB, or null.
 * @param {string} output
 * @param {number} maxUpload
 * @returns {string | null}
 */
function uploadProblem(output, maxUpload) {
  const size = uploadKiB(output)
  if (size === null) return 'wrangler reported no upload size to check against --max-upload'
  return size > maxUpload ? `the Worker is ${size} KiB, over the limit of ${maxUpload} KiB: look for a dependency it does not need` : null
}

const TEXT_MODULE = /\.(?:m?js|html|css|txt|svg|json)$/

/**
 * Each bundled text file in `dir` that V8 has to store at two bytes per character, with the first
 * character outside Latin-1 that causes it.
 * @param {string} dir
 * @returns {string[]}
 */
export function wideModules(dir) {
  return readdirSync(dir).filter((file) => TEXT_MODULE.test(file)).flatMap((file) => {
    const text = readFileSync(join(dir, file), 'utf8')
    const at = text.search(/[^\u0000-\u00ff]/)
    if (at === -1) return []
    const code = text.charCodeAt(at).toString(16).toUpperCase().padStart(4, '0')
    return `${file} has U+${code}, so its ${text.length} characters take two bytes each in memory: write it as an escape near ${JSON.stringify(text.slice(Math.max(0, at - 40), at + 20))}`
  })
}

/**
 * The project's own wrangler config in `cwd`, named explicitly so a build redirect
 * (`.wrangler/deploy/config.json`, written by @cloudflare/vite-plugin) cannot stand in for it:
 * that redirect points at the flattened build output, where `--env` is ignored.
 * @param {string} cwd
 * @param {(path: string) => boolean} [exists]
 * @returns {string | undefined}
 */
export function sourceConfig(cwd, exists = existsSync) {
  return CONFIG_FILES.find((file) => exists(join(cwd, file)))
}

/**
 * Whether wrangler runs the project's own build command before it bundles.
 * @param {string} configText
 * @returns {boolean}
 */
export function hasCustomBuild(configText) {
  return CUSTOM_BUILD.test(configText)
}

/** @param {string} env */
function label(env) {
  return env ? `--env ${env}` : 'top-level'
}

/**
 * One wrangler run, resolved with its exit status and combined stdout and stderr.
 * @param {string[]} args
 * @param {string} cwd
 * @returns {Promise<{ status: number | null, output: string }>}
 */
function runWrangler(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn('npx', ['--no-install', 'wrangler', ...args], { cwd, shell: process.platform === 'win32' })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk })
    child.on('error', (error) => resolve({ status: null, output: `${output}${error.message}` }))
    child.on('close', (status) => resolve({ status, output }))
  })
}

/**
 * `wrangler deploy --dry-run` for each environment: bundles the Worker the way a deploy would and
 * fails on a bundling error or any configuration warning. `""` is the top-level config. Runs all at
 * once, or one by one when the config has a custom build, which writes to the same output each time.
 * `wranglerArgs` go to wrangler as given, e.g. `--no-bundle` for a Worker only Vite can bundle.
 * `maxUpload` fails an environment whose uncompressed Worker is larger, in KiB, and `oneByte` one
 * with a script or text module that {@link wideModules} finds.
 * Results come back in the order `envs` named them.
 * @param {{ envs: string[], config?: string, maxUpload?: number, oneByte?: boolean, wranglerArgs?: string[], cwd?: string, run?: (args: string[]) => Promise<{ status: number | null, output: string }> | { status: number | null, output: string } }} options
 * @returns {Promise<{ env: string, ok: boolean, problem?: string, uploadKiB?: number }[]>}
 */
export async function checkWrangler({ envs, config, maxUpload, oneByte = false, wranglerArgs = [], cwd = process.cwd(), run }) {
  const exec = run ?? ((args) => runWrangler(args, cwd))
  const file = config ?? sourceConfig(cwd)
  const path = file && resolve(cwd, file)
  const check = async (env) => {
    const outdir = mkdtempSync(join(tmpdir(), 'wrangler-check-'))
    try {
      const args = ['deploy', '--dry-run', '--outdir', outdir, ...(file ? ['--config', file] : []), ...(env ? ['--env', env] : []), ...wranglerArgs]
      const { status, output } = await exec(args)
      const warnings = configWarnings(output)
      if (warnings) return { env, ok: false, problem: warnings }
      if (status !== 0) return { env, ok: false, problem: output.replace(ANSI, '').trim().split('\n').slice(-20).join('\n') }
      const size = uploadKiB(output)
      const reported = size === null ? {} : { uploadKiB: size }
      const tooLarge = maxUpload === undefined ? null : uploadProblem(output, maxUpload)
      const problems = [...(tooLarge ? [tooLarge] : []), ...(oneByte ? wideModules(outdir) : [])]
      return problems.length > 0 ? { env, ok: false, problem: problems.join('\n'), ...reported } : { env, ok: true, ...reported }
    } finally {
      rmSync(outdir, { recursive: true, force: true })
    }
  }
  if (!path || !existsSync(path) || !hasCustomBuild(readFileSync(path, 'utf8'))) return Promise.all(envs.map(check))
  const results = []
  for (const env of envs) results.push(await check(env))
  return results
}

/**
 * The value after `name` in `args`, and the arguments without the pair.
 * @param {string[]} args
 * @param {string} name
 * @returns {{ value?: string, rest: string[] }}
 */
function takeOption(args, name) {
  const at = args.indexOf(name)
  if (at === -1) return { rest: args }
  const value = args[at + 1]
  if (value === undefined) throw new Error(`${name} needs a value`)
  return { value, rest: [...args.slice(0, at), ...args.slice(at + 2)] }
}

/**
 * `[--config <file>] [--max-upload <KiB>] [--one-byte] <env>... [-- <wrangler args>]` into the
 * environments to check; `top` or `""` is the top level, no environment means the top level alone, and everything
 * after `--` goes to wrangler unchanged.
 * @param {string[]} args
 * @returns {{ envs: string[], config?: string, maxUpload?: number, oneByte?: boolean, wranglerArgs: string[] }}
 */
export function parseCheckArgs(args) {
  const split = args.indexOf('--')
  const own = split === -1 ? args : args.slice(0, split)
  const wranglerArgs = split === -1 ? [] : args.slice(split + 1)
  const { value: config, rest: afterConfig } = takeOption(own, '--config')
  const { value: limit, rest: afterLimit } = takeOption(afterConfig, '--max-upload')
  const rest = afterLimit.filter((arg) => arg !== '--one-byte')
  const maxUpload = limit === undefined ? undefined : Number(limit)
  if (maxUpload !== undefined && !(maxUpload > 0)) throw new Error(`--max-upload needs a size in KiB, got "${limit}"`)
  const envs = rest.map((env) => (env === 'top' ? '' : env))
  return { envs: envs.length > 0 ? envs : [''], ...(config ? { config } : {}), ...(maxUpload === undefined ? {} : { maxUpload }), ...(rest.length < afterLimit.length ? { oneByte: true } : {}), wranglerArgs }
}

export { label as envLabel }
