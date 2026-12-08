import type { ChangelogRelease } from './release'

/** The build's `__APP_VERSION__`; `fallback` (default `dev`) when it is absent or empty. */
export declare function appVersion(fallback?: string): string
/** The build's `__APP_CHANGELOG__`; empty when it is absent. */
export declare function appChangelog(): readonly ChangelogRelease[]
