#!/usr/bin/env node
// `workspace-check <script> [--with <unit>]... [--no-cache]`: run a script in every workspace, skipping those whose inputs are unchanged since a passing run.
import { parseCheckArgs, workspaceCheck } from './check.js'

const args = parseCheckArgs(process.argv.slice(2))
if (!args) {
  console.error('usage: workspace-check <script> [--with <unit>]... [--no-cache]')
  process.exit(2)
}
const { skipped, outcomes } = await workspaceCheck(args)
const failed = outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.workspace)
console.log(`${args.task}: ${skipped.length} skipped, ${outcomes.length - failed.length} passed, ${failed.length} failed`)
if (failed.length > 0) {
  console.error(`${args.task} failed in: ${failed.join(', ')}`)
  process.exit(1)
}
