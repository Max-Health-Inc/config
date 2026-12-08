/* global __APP_VERSION__, __APP_CHANGELOG__ */
/** Runtime side of `releaseDefines` and the `build-version` bin: reads the defines a build injects. */

/** The build's `__APP_VERSION__`; `fallback` when it is absent or empty (dev, tests). */
export function appVersion(fallback = 'dev') {
  return typeof __APP_VERSION__ === 'string' && __APP_VERSION__ !== '' ? __APP_VERSION__ : fallback
}

/** The build's `__APP_CHANGELOG__`; empty when it is absent. */
export function appChangelog() {
  return typeof __APP_CHANGELOG__ !== 'undefined' && Array.isArray(__APP_CHANGELOG__) ? __APP_CHANGELOG__ : []
}
