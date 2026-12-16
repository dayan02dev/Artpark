/**
 * @artpark/api-client — the typed fetch client Sessions B & C use to talk to the ARTPARK API.
 *
 * Built on `openapi-fetch` typed against `docs/openapi.yaml` via `@artpark/shared-types` (no
 * duplicated types). Errors are returned as a typed `ApiResult`, never thrown. Plain fetch, so it
 * runs in both SPAs and in tests. See the package README for candidate + HR usage examples.
 */
export { createClient } from './client.js';
export type { ApiClient, CreateClientOptions } from './client.js';

export {
  DEFAULT_API_BASE_URL,
  DEFAULT_IDENTITY_API_URL,
  CLIENT_SCORING_VERSION,
} from './constants.js';

// Single login: the shared ARTPARK identity API (sign-in happens there; the token is then exchanged
// at `POST /auth/session` for a portal session).
export {
  createIdentityClient,
  PASSWORD_RULES,
  checkPasswordRules,
  isPasswordValid,
} from './identity.js';
export type {
  CreateIdentityClientOptions,
  IdentityApp,
  IdentityClient,
  IdentityTokens,
  PasswordRule,
  PasswordRuleCheck,
  PasswordRuleId,
} from './identity.js';

// Note: `ok`/`err`/`networkErr` are internal result constructors — deliberately NOT exported (the
// names are too generic for a public surface). Consumers branch on `result.ok` and use the guards.
export { NETWORK_ERROR } from './result.js';
export type { ApiResult, ApiOk, ApiErr, ApiErrorBody } from './result.js';

export { isApiError, isErr, isNetworkError } from './errors.js';

export { OPERATIONS, EXCLUDED_V1_1_OPERATIONS } from './operations.js';
export type { ClientOperationId, HttpMethod, OperationInfo } from './operations.js';

// Re-export the contract types so consumers can get types + client from one package if preferred.
export type * from '@artpark/shared-types';
