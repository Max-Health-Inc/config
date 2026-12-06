import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

/**
 * @typedef {{ units: string[], dirs: string[], files: string[] }} Inputs
 * @typedef {Inputs & { key: string }} KeyedInputs
 */

const ROOT_UNIT = '.'
const INPUTS_SALT = 'inputs\n'
const TSCONFIG = /(^|\/)tsconfig[^/]*\.json$/
const PNPM_PACKAGE = /^\s*-\s*['"]?([^'"#\s]+)['"]?/

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** @param {unknown} value @returns {string[] | undefined} */
const stringArray = (value) => (Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value : undefined)

/**
 * The workspace patterns of package.json `workspaces` (bun, npm, yarn), else of pnpm-workspace.yaml.
 * @param {string} root
 * @returns {string[]}
 */
export function workspacePatterns(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const declared = isRecord(manifest) ? manifest.workspaces : undefined
  const listed = stringArray(declared) ?? (isRecord(declared) ? stringArray(declared.packages) : undefined)
  if (listed) return listed
  const pnpm = join(root, 'pnpm-workspace.yaml')
  if (!existsSync(pnpm)) return []
  const lines = readFileSync(pnpm, 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => /^packages:\s*$/.test(line))
  if (start < 0) return []
  const patterns = []
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break
    const match = PNPM_PACKAGE.exec(line)
    if (match?.[1] && !match[1].startsWith('!')) patterns.push(match[1])
  }
  return patterns
}

/**
 * Workspace directories, slash-separated and relative to `root`: each pattern is a path or ends in `/*`.
 * @param {string} root
 * @returns {string[]}
 */
export function workspaceDirs(root) {
  return workspacePatterns(root).flatMap((pattern) => {
    const clean = pattern.replace(/^\.\//, '').replace(/\/$/, '')
    if (!clean.endsWith('/*')) return existsSync(join(root, clean, 'package.json')) ? [clean] : []
    const parent = clean.slice(0, -2)
    if (!existsSync(join(root, parent))) return []
    return readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, parent, entry.name, 'package.json')))
      .map((entry) => `${parent}/${entry.name}`)
  }).sort()
}

/** @param {unknown} value @returns {KeyedInputs | undefined} */
export function parseInputs(value) {
  if (!isRecord(value) || typeof value.key !== 'string') return undefined
  const units = stringArray(value.units)
  const dirs = stringArray(value.dirs)
  const files = stringArray(value.files)
  return units && dirs && files ? { key: value.key, units, dirs, files } : undefined
}

/**
 * The files a workspace's result can depend on, grouped by unit: a workspace, a top-level directory,
 * or the root's own files. A unit counts whole, every git-visible file in it.
 */
export class Repo {
  /** @type {Map<string, string>} */
  #hashes = new Map()
  /** @type {Map<string, string[]>} */
  #byUnit = new Map()
  /** @type {Map<string, ts.SourceFile>} */
  #sourceFiles = new Map()

  /** @param {string} root @param {string[]} workspaces */
  constructor(root, workspaces) {
    this.root = root
    this.workspaces = workspaces
    const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--deduplicate', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    for (const rel of listed.split('\0').filter(Boolean)) {
      const unit = this.unitOf(rel)
      if (unit === ROOT_UNIT && rel.endsWith('.md')) continue
      this.#byUnit.set(unit, [...(this.#byUnit.get(unit) ?? []), rel])
    }
  }

  /** @param {string} path */
  #toRel(path) {
    return relative(this.root, path).split(sep).join('/')
  }

  /** @param {string} unit */
  size(unit) {
    return this.#byUnit.get(unit)?.length ?? 0
  }

  /** @param {string} rel */
  unitOf(rel) {
    const workspace = this.workspaces.find((dir) => rel === dir || rel.startsWith(`${dir}/`))
    if (workspace) return workspace
    const slash = rel.indexOf('/')
    return slash < 0 ? ROOT_UNIT : rel.slice(0, slash)
  }

  /** @param {string} rel */
  hash(rel) {
    const known = this.#hashes.get(rel)
    if (known) return known
    const path = join(this.root, rel)
    const digest = existsSync(path) ? createHash('sha1').update(readFileSync(path)).digest('hex') : 'missing'
    this.#hashes.set(rel, digest)
    return digest
  }

  /** @param {string} salt @param {Inputs} inputs */
  key(salt, inputs) {
    const files = new Set([...inputs.files, ...inputs.units.flatMap((unit) => this.#byUnit.get(unit) ?? []), ...inputs.dirs.flatMap((dir) => walk(this.root, dir))])
    const digest = createHash('sha256').update(salt)
    for (const rel of [...files].sort()) digest.update(`${rel}\t${this.hash(rel)}\n`)
    return digest.digest('hex')
  }

  /**
   * The workspace's inputs, recomputed only when a file they were computed from changed.
   * @param {string} workspace @param {string} cacheDir @returns {Inputs}
   */
  cachedInputs(workspace, cacheDir) {
    const path = join(cacheDir, `${workspace.replaceAll('/', '__')}.json`)
    const saved = existsSync(path) ? parseInputs(JSON.parse(readFileSync(path, 'utf8'))) : undefined
    if (saved && this.key(INPUTS_SALT, saved) === saved.key) return { units: saved.units, dirs: saved.dirs, files: saved.files }
    const inputs = this.inputs(workspace)
    mkdirSync(cacheDir, { recursive: true })
    writeFileSync(path, JSON.stringify({ ...inputs, key: this.key(INPUTS_SALT, inputs) }))
    return inputs
  }

  /**
   * Every unit the workspace's tsconfig programs reach, plus the targets of relative imports, `paths`
   * and `rootDirs`, so a new file that would change a resolution is seen.
   * @param {string} workspace @returns {Inputs}
   */
  inputs(workspace) {
    const units = new Set([ROOT_UNIT, workspace])
    /** @type {Set<string>} */
    const dirs = new Set()
    /** @type {Set<string>} */
    const files = new Set()
    /** @param {string} path */
    const addPath = (path) => {
      const rel = this.#toRel(path)
      if (!outsideRepo(rel)) units.add(this.unitOf(rel))
    }
    for (const tsconfig of (this.#byUnit.get(workspace) ?? []).filter((rel) => TSCONFIG.test(rel))) {
      const parsed = ts.getParsedCommandLineOfConfigFile(join(this.root, tsconfig), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined })
      if (!parsed) continue
      for (const dir of Object.keys(parsed.wildcardDirectories ?? {})) {
        const rel = this.#toRel(dir)
        if (outsideRepo(rel)) continue
        units.add(this.unitOf(rel))
        dirs.add(rel)
      }
      const base = parsed.options.pathsBasePath
      for (const target of Object.values(parsed.options.paths ?? {}).flat()) {
        if (typeof base === 'string') addPath(resolve(base, target.split('*')[0] ?? ''))
      }
      for (const dir of parsed.options.rootDirs ?? []) addPath(dir)
      for (const sourceFile of this.#program(parsed).getSourceFiles()) {
        const real = realpathSync(sourceFile.fileName)
        const rel = this.#toRel(real)
        if (outsideRepo(rel)) continue
        files.add(rel)
        units.add(this.unitOf(rel))
        const { importedFiles, referencedFiles } = ts.preProcessFile(sourceFile.text, true, true)
        for (const { fileName } of [...importedFiles, ...referencedFiles]) {
          if (fileName.startsWith('.')) addPath(resolve(dirname(real), fileName))
        }
      }
    }
    return { units: [...units].sort(), dirs: [...dirs].sort(), files: [...files].sort() }
  }

  /** @param {ts.ParsedCommandLine} parsed */
  #program(parsed) {
    const host = ts.createCompilerHost(parsed.options)
    const getSourceFile = host.getSourceFile.bind(host)
    host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
      const cacheKey = `${fileName}|${JSON.stringify(languageVersion)}`
      const cached = this.#sourceFiles.get(cacheKey)
      if (cached) return cached
      const created = getSourceFile(fileName, languageVersion, onError, shouldCreate)
      if (created) this.#sourceFiles.set(cacheKey, created)
      return created
    }
    return ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, ...(parsed.projectReferences && { projectReferences: parsed.projectReferences }), host })
  }
}

/** @param {string} rel */
function outsideRepo(rel) {
  return rel.startsWith('..') || rel.split('/').includes('node_modules')
}

/** @param {string} root @param {string} rel @returns {string[]} */
function walk(root, rel) {
  const path = join(root, rel)
  if (!existsSync(path)) return []
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === '.git') return []
    const child = rel === ROOT_UNIT ? entry.name : `${rel}/${entry.name}`
    if (entry.isDirectory()) return walk(root, child)
    return /\.(?:[cm]?tsx?|[cm]?jsx?|json)$/.test(entry.name) ? [child] : []
  })
}
