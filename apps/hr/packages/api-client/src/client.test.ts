import { describe, expect, it, vi } from 'vitest';
import { createClient } from './client.js';

/** Build a mock `fetch` that returns the given status + JSON body, and records the request. */
function mockFetch(status: number, body: unknown) {
  const calls: Request[] = [];
  const fn = vi.fn((input: Request | string | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    calls.push(req);
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });
  return { fn: fn as unknown as typeof globalThis.fetch, calls };
}

/**
 * Build a mock `fetch` returning a fully custom `Response` (raw body + headers), recording requests.
 * Used to exercise empty bodies, non-envelope error bodies, and proxy-style text/HTML responses.
 */
function rawFetch(makeResponse: () => Response) {
  const calls: Request[] = [];
  const fn = vi.fn((input: Request | string | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    calls.push(req);
    return Promise.resolve(makeResponse());
  });
  return { fn: fn as unknown as typeof globalThis.fetch, calls };
}

const BASE = 'http://api.test/api/v1';

describe('createClient', () => {
  it('returns { ok:true, data } with the typed body on a 2xx', async () => {
    const { fn } = mockFetch(200, { status: 'ok', version: 'v1' });
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.GET('/health', {});
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.status).toBe(200);
      expect(res.data).toEqual({ status: 'ok', version: 'v1' });
    }
  });

  it('returns { ok:false, error } (NOT thrown) with the contract envelope on a 4xx', async () => {
    const { fn } = mockFetch(409, { error: { code: 'ALREADY_APPLIED', message: 'dupe' } });
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.POST('/applications', { body: { roleId: 'r01' } });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.error).toEqual({ code: 'ALREADY_APPLIED', message: 'dupe' });
    }
  });

  it('attaches the bearer header when getToken returns a token', async () => {
    const { fn, calls } = mockFetch(200, { status: 'ok', version: 'v1' });
    const client = createClient({ baseUrl: BASE, fetch: fn, getToken: () => 'tok-123' });
    await client.GET('/health', {});
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer tok-123');
  });

  it('omits the bearer header when getToken returns nothing (public endpoints)', async () => {
    const { fn, calls } = mockFetch(200, { items: [], total: 0 });
    const client = createClient({ baseUrl: BASE, fetch: fn });
    await client.GET('/public/roles', {});
    expect(calls[0]?.headers.get('Authorization')).toBeNull();
  });

  it('supports an async getToken', async () => {
    const { fn, calls } = mockFetch(200, { status: 'ok', version: 'v1' });
    const client = createClient({
      baseUrl: BASE,
      fetch: fn,
      getToken: () => Promise.resolve('async-tok'),
    });
    await client.GET('/health', {});
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer async-tok');
  });

  it('fires onUnauthorized on a 401 (refresh hook point)', async () => {
    const { fn } = mockFetch(401, { error: { code: 'UNAUTHORIZED', message: 'no' } });
    const onUnauthorized = vi.fn();
    const client = createClient({ baseUrl: BASE, fetch: fn, onUnauthorized });
    const res = await client.GET('/auth/me', {});
    expect(res.ok).toBe(false);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('does NOT fire onUnauthorized on a non-401 error', async () => {
    const { fn } = mockFetch(403, { error: { code: 'FORBIDDEN', message: 'no' } });
    const onUnauthorized = vi.fn();
    const client = createClient({ baseUrl: BASE, fetch: fn, onUnauthorized });
    await client.GET('/candidates', {});
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('maps a transport failure to a NETWORK_ERROR result instead of throwing', async () => {
    const fn = vi.fn(async () => {
      await Promise.resolve();
      throw new TypeError('connection refused');
    }) as unknown as typeof globalThis.fetch;
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.GET('/health', {});
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('NETWORK_ERROR');
      expect(res.status).toBe(0);
    }
  });

  // ── empty-body responses ──────────────────────────────────────────────────────────────────

  it('treats a 2xx with an empty body as ok with undefined data (202 delete-request / 204)', async () => {
    // /candidates/me/delete-request returns 202 with no body in the contract.
    const { fn } = rawFetch(() => new Response(null, { status: 202 }));
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.POST('/candidates/me/delete-request', {});
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.status).toBe(202);
      expect(res.data).toBeUndefined();
    }
  });

  it('treats a non-2xx with an EMPTY body (Content-Length: 0) as a failure, not a spurious ok', async () => {
    // Regression pin: openapi-fetch returns `error: undefined` for a bodyless non-2xx, which must
    // NOT be reported as ok. toResult discriminates on response.ok, not on error presence.
    const { fn } = rawFetch(
      () => new Response('', { status: 403, headers: { 'Content-Length': '0' } }),
    );
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.GET('/candidates', {});
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.error.code).toBe('HTTP_ERROR');
    }
  });

  it('treats a 500 with an empty body as an HTTP_ERROR failure', async () => {
    const { fn } = rawFetch(() => new Response(null, { status: 500 }));
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.GET('/health', {});
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(500);
      expect(res.error.code).toBe('HTTP_ERROR');
    }
  });

  // ── non-envelope error bodies (the HTTP_ERROR fallback in toResult) ────────────────────────

  it('wraps a non-envelope JSON error body in HTTP_ERROR (does not leak the raw body)', async () => {
    const { fn } = mockFetch(500, { message: 'boom', stack: 'secret' });
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.GET('/health', {});
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(500);
      expect(res.error.code).toBe('HTTP_ERROR');
      expect(res.error.message).toBe('Request failed with status 500');
    }
  });

  it('wraps a plain-text / HTML proxy error body (502) in HTTP_ERROR', async () => {
    const { fn } = rawFetch(
      () =>
        new Response('<html>502 Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    const client = createClient({ baseUrl: BASE, fetch: fn });
    const res = await client.GET('/public/roles', {});
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(502);
      expect(res.error.code).toBe('HTTP_ERROR');
    }
  });

  // ── outgoing request URL: path + query serialization actually hits the wire ────────────────

  it('serializes path params into the request URL', async () => {
    const { fn, calls } = mockFetch(200, { id: 'r01' });
    const client = createClient({ baseUrl: BASE, fetch: fn });
    await client.GET('/roles/{roleId}', { params: { path: { roleId: 'r01' } } });
    expect(calls[0]?.url).toBe(`${BASE}/roles/r01`);
  });

  it('serializes query params into the request URL', async () => {
    const { fn, calls } = mockFetch(200, { items: [], total: 0 });
    const client = createClient({ baseUrl: BASE, fetch: fn });
    await client.GET('/public/roles', {
      params: { query: { workMode: 'remote_india', limit: 10, offset: 20 } },
    });
    const url = calls[0]?.url ?? '';
    expect(url.startsWith(`${BASE}/public/roles?`)).toBe(true);
    const qs = new URL(url).searchParams;
    expect(qs.get('workMode')).toBe('remote_india');
    expect(qs.get('limit')).toBe('10');
    expect(qs.get('offset')).toBe('20');
  });

  // ── onUnauthorized: async variant + no auto-retry (documented behavior) ────────────────────

  it('awaits an async onUnauthorized on a 401', async () => {
    const { fn } = mockFetch(401, { error: { code: 'UNAUTHORIZED', message: 'no' } });
    let resolved = false;
    const onUnauthorized = vi.fn(async () => {
      await Promise.resolve();
      resolved = true;
    });
    const client = createClient({ baseUrl: BASE, fetch: fn, onUnauthorized });
    const res = await client.GET('/auth/me', {});
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(resolved).toBe(true);
    // The 401 is still surfaced as a failure — the hook does NOT swallow it.
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(401);
  });

  it('does NOT auto-retry after onUnauthorized — the request is made exactly once', async () => {
    const { fn, calls } = mockFetch(401, { error: { code: 'UNAUTHORIZED', message: 'no' } });
    const onUnauthorized = vi.fn();
    const client = createClient({ baseUrl: BASE, fetch: fn, onUnauthorized });
    await client.GET('/auth/me', {});
    // v1 skeleton behavior: the hook is a notification point, not a retry loop.
    expect(fn).toHaveBeenCalledOnce();
    expect(calls.length).toBe(1);
  });
});
