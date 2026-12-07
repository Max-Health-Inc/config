#!/usr/bin/env node
// Prints this build's version for `wrangler deploy --define __APP_VERSION__`: `build-version`.
import { readPackageVersion, resolveBuildVersion } from './release.js'

process.stdout.write(resolveBuildVersion(readPackageVersion(process.cwd()), process.env))
