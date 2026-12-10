/**
 * Shared ESLint rule objects.
 *
 * Use these when you need to compose rules into a custom flat config
 * (e.g. with eslint-config-next) instead of using the factory functions.
 *
 * @example
 * import { sharedRules, typeCheckedRules } from '@max-health-inc/config/eslint/rules'
 */

// ── Best practice rules (language-agnostic, also part of sharedRules) ──
export const bestPracticeRules = {
  'eqeqeq': ['error', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'prefer-const': 'error',
  'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
  'no-debugger': 'error',
  'no-duplicate-imports': 'error',
}

// ── TypeScript strict rules ─────────────────────────────────
export const sharedRules = {
  '@typescript-eslint/no-unused-vars': [
    'error',
    { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true },
  ],
  '@typescript-eslint/no-explicit-any': 'error',
  '@typescript-eslint/consistent-type-imports': [
    'error',
    { prefer: 'type-imports', fixStyle: 'inline-type-imports', disallowTypeAnnotations: false },
  ],
  '@typescript-eslint/no-unused-expressions': 'error',
  ...bestPracticeRules,
}

// ── Type-checked rules (async bugs, and `any` leaking in) ───
// The no-unsafe rules catch the `any` that `JSON.parse` and `Response.json()` return before it
// reaches typed code: parse it with a schema instead.
export const typeCheckedRules = {
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/await-thenable': 'error',
  '@typescript-eslint/no-misused-promises': 'error',
  '@typescript-eslint/no-unsafe-assignment': 'error',
  '@typescript-eslint/no-unsafe-member-access': 'error',
  '@typescript-eslint/no-unsafe-argument': 'error',
  '@typescript-eslint/no-unsafe-call': 'error',
  '@typescript-eslint/no-unsafe-return': 'error',
  '@typescript-eslint/no-unnecessary-type-assertion': 'error',
}

// ── Security rules (backend packages) ───────────────────────
export const securityRules = {
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
}

// ── PHI-safe logging (opt-in) ───────────────────────────────
const LOG_CALL =
  "CallExpression[callee.type='MemberExpression'][callee.object.name=/^(log|logger|[a-z][A-Za-z]*Log)$/][callee.property.name=/^(debug|info|warn|error)$/]"

const PERSONAL_FIELDS = 'patientId|patient|subject|name|givenName|familyName|email|phone|birthDate|address|body|detail|content|text|prompt|messages'

/**
 * For apps whose errors and requests can carry health information: a log call takes a fixed
 * message, an error object (`{ err }`, written per `setErrorDetail`) and plain values, never an
 * error's message as text, a field that names a person or holds what they sent, or a message
 * built from values.
 */
export const phiLogRules = {
  'no-restricted-syntax': [
    'error',
    {
      selector: `${LOG_CALL} MemberExpression[property.name='message']`,
      message: 'Log the error object ({ err }), not its message: the message can quote a record.',
    },
    {
      selector: `${LOG_CALL} CallExpression[callee.name='String']`,
      message: 'Log the error object ({ err }), not String(error): the text can quote a record.',
    },
    {
      selector: `${LOG_CALL} > ObjectExpression > Property[key.name=/^(${PERSONAL_FIELDS})$/]`,
      message: 'This field can name a person or carry what they sent; the request id is enough to find the request.',
    },
    {
      selector: `${LOG_CALL} > TemplateLiteral[expressions.length>0]`,
      message: 'Write the message as fixed text and pass values as fields.',
    },
  ],
}

// ── Strict rules (opt-in) ───────────────────────────────────
export const strictRules = {
  '@typescript-eslint/no-non-null-assertion': 'error',
  '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
  '@typescript-eslint/no-empty-object-type': 'error',
  'object-shorthand': ['error', 'always'],
  'prefer-template': 'warn',
}

// ── Bun test runner (bun-types gaps) ────────────────────────
// bun-types declares `expect(p).rejects/resolves` matchers as returning void although
// they return promises that must be awaited, and `mock.module` as `void | Promise<void>`.
export const bunTestRules = {
  '@typescript-eslint/await-thenable': 'off',
  '@typescript-eslint/no-floating-promises': [
    'error',
    { allowForKnownSafeCalls: [{ from: 'package', package: 'bun:test', name: 'module' }] },
  ],
}
