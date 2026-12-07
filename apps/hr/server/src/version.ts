/** API version + base path, in one place. Matches the contract's `servers[].url` (`/api/v1`). */
export const API_VERSION = 'v1' as const;
export const API_BASE_PATH = `/api/${API_VERSION}` as const;
