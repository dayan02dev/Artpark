import { SCORING_VERSION } from '@artpark/shared-types';

/** Default API base URL (local dev). Override per-environment via `createClient({ baseUrl })`. */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

/** The scoring version this client understands, re-exported from shared-types for callers. */
export const CLIENT_SCORING_VERSION = SCORING_VERSION;
