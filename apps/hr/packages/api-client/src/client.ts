/**
 * The ARTPARK API client — a thin, framework-agnostic wrapper over `openapi-fetch` typed against
 * the contract's `paths` (from `@artpark/shared-types`, so there is zero type duplication).
 *
 * What this layer adds over raw openapi-fetch:
 *   • Bearer auth: a request middleware attaches `Authorization: Bearer <token>` from `getToken()`.
 *   • A refresh hook point: `onUnauthorized()` fires on a 401 — the seam task 1.A.1 wires token
 *     refresh into. In v1 it is an optional no-op callback.
 *   • Result normalization: every call returns our `ApiResult<T>` ({ ok, data | error, status }) —
 *     errors are RETURNED, never thrown, and transport failures map to a NETWORK_ERROR result.
 *
 * Plain `fetch` (injectable) — works in both SPAs and in tests with a mock.
 */
import createFetchClient, {
  type Client as FetchClient,
  type MaybeOptionalInit,
  type MethodResponse,
} from 'openapi-fetch';
import type { HttpMethod, PathsWithMethod } from 'openapi-typescript-helpers';
import type { paths } from '@artpark/shared-types';
import { DEFAULT_API_BASE_URL } from './constants.js';
import { err, networkErr, ok, type ApiResult } from './result.js';
import { isApiError } from './errors.js';

export interface CreateClientOptions {
  /** API base URL. Defaults to `http://localhost:4000/api/v1`. */
  baseUrl?: string;
  /**
   * Returns the current bearer token (or null/undefined when unauthenticated). May be async.
   * Called before every request; public endpoints work fine when it returns nothing.
   */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Refresh hook point — invoked when a response is 401. Task 1.A.1 wires real token refresh here.
   * Returning nothing is fine (v1 default); it does not auto-retry in this skeleton.
   */
  onUnauthorized?: () => void | Promise<void>;
  /** Injectable fetch (defaults to global fetch) — pass a mock in tests. */
  fetch?: typeof globalThis.fetch;
}

/** A typed openapi-fetch call result. */
interface FetchCallResult {
  data?: unknown;
  error?: unknown;
  response: Response;
}

/** Normalize an openapi-fetch `{ data, error, response }` into our `ApiResult`. */
function toResult<T>(result: FetchCallResult): ApiResult<T> {
  const status = result.response.status;
  // Discriminate on the HTTP status, NOT on `error` presence: openapi-fetch returns
  // `error: undefined` for a non-2xx with an empty body (e.g. Content-Length: 0), which must still
  // be a failure result — not a spurious `ok`.
  if (!result.response.ok) {
    // If openapi-fetch parsed our contract envelope, surface it; otherwise wrap in HTTP_ERROR
    // (covers empty bodies, plain text/HTML from proxies, and non-envelope JSON).
    if (isApiError(result.error)) {
      return err(status, result.error.error);
    }
    return err(status, { code: 'HTTP_ERROR', message: `Request failed with status ${status}` });
  }
  // 2xx — `data` may be `undefined` for an empty body (e.g. 202 delete-request, 204).
  return ok<T>(status, result.data as T);
}

/** The underlying openapi-fetch client type, specialised to our contract `paths`. */
type RawClient = FetchClient<paths>;

/**
 * A typed method mirroring openapi-fetch's `ClientMethod` (identical path/params/body inference) but
 * returning our `Promise<ApiResult<T>>` instead of `Promise<{ data, error, response }>`. The success
 * `data` type comes from openapi-fetch's own `MethodResponse` helper, so nothing is hand-reconstructed
 * and no contract type is duplicated.
 */
type ApiClientMethod<Method extends HttpMethod> = <
  Path extends PathsWithMethod<paths, Method>,
  Init extends MaybeOptionalInit<paths[Path], Method>,
>(
  url: Path,
  ...init: Init extends undefined ? [init?: Init] : [init: Init]
) => Promise<ApiResult<MethodResponse<RawClient, Method, Path, Init>>>;

/** The client surface: typed methods (contract inference) each returning our `ApiResult`. */
export interface ApiClient {
  GET: ApiClientMethod<'get'>;
  POST: ApiClientMethod<'post'>;
  PUT: ApiClientMethod<'put'>;
  PATCH: ApiClientMethod<'patch'>;
  DELETE: ApiClientMethod<'delete'>;
  /** The underlying openapi-fetch client, for advanced use (adding middleware, etc.). */
  raw: RawClient;
}

/** Create a configured API client. */
export function createClient(options: CreateClientOptions = {}): ApiClient {
  const baseUrl = options.baseUrl ?? DEFAULT_API_BASE_URL;
  const raw = createFetchClient<paths>({
    baseUrl,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  // Bearer token middleware — attaches the token (if any) to every outgoing request.
  raw.use({
    async onRequest({ request }) {
      const token = await options.getToken?.();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
    async onResponse({ response }) {
      if (response.status === 401) await options.onUnauthorized?.();
      return response;
    },
  });

  // Runtime wrapper — one per HTTP method. Typing is applied by the `ApiClient` interface below.
  type RawMethod = (path: unknown, init?: unknown) => Promise<FetchCallResult>;
  function wrap(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE') {
    const fn = raw[method] as RawMethod;
    return async (path: unknown, init?: unknown): Promise<ApiResult<unknown>> => {
      try {
        return toResult(await fn(path, init));
      } catch (e) {
        return networkErr(e instanceof Error ? e.message : 'Network request failed');
      }
    };
  }

  const client: ApiClient = {
    GET: wrap('GET') as ApiClient['GET'],
    POST: wrap('POST') as ApiClient['POST'],
    PUT: wrap('PUT') as ApiClient['PUT'],
    PATCH: wrap('PATCH') as ApiClient['PATCH'],
    DELETE: wrap('DELETE') as ApiClient['DELETE'],
    raw,
  };
  return client;
}
