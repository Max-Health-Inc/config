import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Linter } from 'eslint'
import { phiLogRules } from './rules.js'
import { createNodeConfig } from './node.js'

const linter = new Linter({ configType: 'flat' })

function problems(code) {
  return linter.verify(code, { languageOptions: { ecmaVersion: 'latest', sourceType: 'module' }, rules: phiLogRules })
}

test('lets a log call carry a fixed message, an error object and plain counts', () => {
  assert.deepEqual(problems('log.error("FHIR search failed", { err, cards: 3, status: 502 })'), [])
  assert.deepEqual(problems('documentLog.warn("Could not read", { err: error })'), [])
})

test('refuses an error message passed as text, which can quote a record', () => {
  assert.equal(problems('log.error("failed", { detail: err.message })').length, 2)
  assert.equal(problems('log.warn("failed", { error: String(error) })').length, 1)
})

test('refuses fields that name a person or carry what they sent', () => {
  for (const field of ['patientId', 'name', 'email', 'birthDate', 'body', 'prompt', 'content']) {
    assert.equal(problems(`log.info("stored", { ${field}: value })`).length, 1, field)
  }
})

test('refuses a message built from values, which belong in fields', () => {
  assert.equal(problems('log.warn(`server ${name} unavailable`)').length, 1)
  assert.deepEqual(problems('log.warn(`server unavailable`)'), [])
})

test('leaves calls on anything but a logger alone', () => {
  assert.deepEqual(problems('response.error({ body: err.message })'), [])
})

test('turns on for the source block only when phi is set', () => {
  const sourceRule = (options) =>
    createNodeConfig({ typeChecked: false, ...options }).find((block) => block.rules?.eqeqeq)?.rules['no-restricted-syntax']
  assert.equal(sourceRule({}), undefined)
  assert.deepEqual(sourceRule({ phi: true }), phiLogRules['no-restricted-syntax'])
})
