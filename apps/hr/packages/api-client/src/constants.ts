import { SCORING_VERSION } from '@artpark/shared-types';

/** Default API base URL (local dev). Override per-environment via `createClient({ baseUrl })`. */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

/**
 * Default identity API origin (local dev): the AP_os API whose `/auth/*` routes front the shared
 * Supabase identity. Override per-environment via `createIdentityClient({ baseUrl })`.
 */
export const DEFAULT_IDENTITY_API_URL = 'http://localhost:8000';

/** The scoring version this client understands, re-exported from shared-types for callers. */
export const CLIENT_SCORING_VERSION = SCORING_VERSION;
