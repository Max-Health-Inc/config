import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { appChangelog, appVersion } from './build-info.js'

const release = { version: '1.2.0', date: '2026-12-01T00:00:00Z', unreleased: false, entries: [] }

function define(name, value) {
  Reflect.set(globalThis, name, value)
}

describe('build info', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, '__APP_VERSION__')
    Reflect.deleteProperty(globalThis, '__APP_CHANGELOG__')
  })

  it('reads the defined version', () => {
    define('__APP_VERSION__', '1.2.0-beta.3')
    assert.equal(appVersion(), '1.2.0-beta.3')
  })

  it('falls back when the version is not defined or empty', () => {
    assert.equal(appVersion(), 'dev')
    define('__APP_VERSION__', '')
    assert.equal(appVersion(), 'dev')
    assert.equal(appVersion('local'), 'local')
  })

  it('reads the defined changelog, empty when absent or not a list', () => {
    assert.deepEqual(appChangelog(), [])
    define('__APP_CHANGELOG__', '')
    assert.deepEqual(appChangelog(), [])
    define('__APP_CHANGELOG__', [release])
    assert.deepEqual(appChangelog(), [release])
  })
})
