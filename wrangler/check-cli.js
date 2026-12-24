#!/usr/bin/env node
// `wrangler-check [--config <file>] [--max-upload <KiB>] [--one-byte] <env>... [-- <wrangler args>]`: dry-run deploy each environment ("top" is the top level).
import { checkWrangler, envLabel, parseCheckArgs } from './check.js'

const { envs, config, maxUpload, oneByte, wranglerArgs } = parseCheckArgs(process.argv.slice(2))
const results = await checkWrangler({ envs, config, maxUpload, oneByte, wranglerArgs })
for (const result of results) {
  console.log(`${result.ok ? '✓' : '✗'} wrangler ${envLabel(result.env)}${result.uploadKiB === undefined ? '' : ` (${result.uploadKiB} KiB)`}`)
  if (result.problem) console.error(`${result.problem}\n`)
}
process.exit(results.every((result) => result.ok) ? 0 : 1)
