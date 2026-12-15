import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPasswordRules, createIdentityClient, isPasswordValid } from './identity.js';

/** A mock `fetch` answering every call with `makeResponse()`, recording each request. */
function mockFetch(makeResponse: () => Response) {
  const calls: Request[] = [];
  const fn = vi.fn((input: Request | string | URL, init?: RequestInit) => {
    calls.push(input instanceof Request ? input : new Request(input, init));
    return Promise.resolve(makeResponse());
  });
  return { fn: fn as unknown as typeof globalThis.fetch, calls };
}

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const BASE = 'http://identity.test';
const TOKEN_BODY = {
  access_token: 'sb-access',
  refresh_token: 'sb-refresh',
  user: { id: 'u_1', email: 'asha@example.com' },
};
const TOKENS = {
  accessToken: 'sb-access',
  refreshToken: 'sb-refresh',
  user: { id: 'u_1', email: 'asha@example.com' },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createIdentityClient — requests and success mapping', () => {
  it('verifyOtp posts { email, token } and maps the token response to camelCase', async () => {
    const { fn, calls } = mockFetch(json(200, TOKEN_BODY));
    const identity = createIdentityClient({ baseUrl: `${BASE}/`, fetch: fn });

    const res = await identity.verifyOtp('asha@example.com', '123456');

    expect(res).toEqual({ ok: true, status: 200, data: TOKENS });
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(`${BASE}/auth/verify-otp`);
    expect(await calls[0]?.json()).toEqual({ email: 'asha@example.com', token: '123456' });
  });

  it('signInWithPassword posts the credentials and returns the same token shape', async () => {
    const { fn, calls } = mockFetch(json(200, TOKEN_BODY));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.signInWithPassword('asha@example.com', 'Secret#123');

    expect(res).toEqual({ ok: true, status: 200, data: TOKENS });
    expect(calls[0]?.url).toBe(`${BASE}/auth/sign-in-password`);
    expect(await calls[0]?.json()).toEqual({ email: 'asha@example.com', password: 'Secret#123' });
  });

  it('requestOtp sends the portal app with the email', async () => {
    const { fn, calls } = mockFetch(json(200, { ok: true, message: 'sent' }));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.requestOtp('asha@example.com', 'careers');

    expect(res.ok).toBe(true);
    expect(calls[0]?.url).toBe(`${BASE}/auth/request-otp`);
    expect(await calls[0]?.json()).toEqual({ email: 'asha@example.com', app: 'careers' });
  });

  it('getPasswordSet reads password_set from GET /auth/me with the bearer token', async () => {
    const { fn, calls } = mockFetch(json(200, { id: 'u_1', email: 'a@b.co', password_set: true }));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.getPasswordSet('sb-access');

    expect(res).toEqual({ ok: true, status: 200, data: true });
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.url).toBe(`${BASE}/auth/me`);
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer sb-access');
  });

  it('setPassword posts the new password with the bearer token', async () => {
    const { fn, calls } = mockFetch(json(200, { ok: true, message: 'Password updated.' }));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.setPassword('sb-access', 'Secret#123');

    expect(res.ok).toBe(true);
    expect(calls[0]?.url).toBe(`${BASE}/auth/set-password`);
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer sb-access');
    expect(await calls[0]?.json()).toEqual({ password: 'Secret#123' });
  });

  it('resolves the global fetch at call time, not when the client is created', async () => {
    const identity = createIdentityClient({ baseUrl: BASE });
    const { fn } = mockFetch(json(200, { id: 'u_1', email: 'a@b.co', password_set: false }));
    vi.stubGlobal('fetch', fn);

    const res = await identity.getPasswordSet('sb-access');

    expect(res).toEqual({ ok: true, status: 200, data: false });
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('createIdentityClient — error normalisation', () => {
  it.each([
    {
      shape: 'its own { error: { code, message } } envelope, code kept as-is',
      status: 422,
      body: { error: { code: 'weak_password', message: 'Password is too weak.' } },
      expected: { code: 'weak_password', message: 'Password is too weak.' },
    },
    {
      shape: 'a FastAPI { detail: string } rate limit',
      status: 429,
      body: { detail: 'Too many sign-in-password requests. Try again in 840s.' },
      expected: {
        code: 'RATE_LIMITED',
        message: 'Too many sign-in-password requests. Try again in 840s.',
      },
    },
    {
      shape: 'a FastAPI validation list (first msg)',
      status: 422,
      body: {
        detail: [
          { loc: ['body', 'password'], msg: 'String should have at least 8 characters' },
          { loc: ['body', 'email'], msg: 'value is not a valid email address' },
        ],
      },
      expected: { code: 'VALIDATION_ERROR', message: 'String should have at least 8 characters' },
    },
    {
      shape: 'a { detail } on a status with no mapped code',
      status: 500,
      body: { detail: 'Internal error' },
      expected: { code: 'HTTP_ERROR', message: 'Internal error' },
    },
  ])('normalises $shape', async ({ status, body, expected }) => {
    const { fn } = mockFetch(json(status, body));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.signInWithPassword('asha@example.com', 'Secret#123');

    expect(res).toEqual({ ok: false, status, error: expected });
  });

  it('wraps a non-JSON failure body (proxy HTML) in HTTP_ERROR', async () => {
    const { fn } = mockFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.requestOtp('asha@example.com', 'careers');

    expect(res).toEqual({
      ok: false,
      status: 502,
      error: { code: 'HTTP_ERROR', message: 'Request failed with status 502' },
    });
  });

  it('maps a transport failure to NETWORK_ERROR with status 0', async () => {
    const fn = vi.fn(() =>
      Promise.reject(new TypeError('Failed to fetch')),
    ) as unknown as typeof globalThis.fetch;
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const res = await identity.verifyOtp('asha@example.com', '123456');

    expect(res).toEqual({
      ok: false,
      status: 0,
      error: { code: 'NETWORK_ERROR', message: 'Failed to fetch' },
    });
  });

  it('rejects a 2xx that is not the documented shape instead of returning half a session', async () => {
    // e.g. the base URL points at a static host that answers every path with index.html.
    const { fn } = mockFetch(() => new Response('<!doctype html>', { status: 200 }));
    const identity = createIdentityClient({ baseUrl: BASE, fetch: fn });

    const verify = await identity.verifyOtp('asha@example.com', '123456');
    const missingUser = await createIdentityClient({
      baseUrl: BASE,
      fetch: mockFetch(json(200, { access_token: 'a', refresh_token: 'r' })).fn,
    }).signInWithPassword('asha@example.com', 'Secret#123');

    for (const res of [verify, missingUser]) {
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('INVALID_RESPONSE');
    }
  });
});

describe('password rules', () => {
  it('reports each rule for the live checklist', () => {
    expect(checkPasswordRules('abc1')).toEqual([
      { id: 'length', label: 'At least 8 characters', passed: false },
      { id: 'upper', label: 'One uppercase letter (A–Z)', passed: false },
      { id: 'lower', label: 'One lowercase letter (a–z)', passed: true },
      { id: 'number', label: 'One number (0–9)', passed: true },
      { id: 'symbol', label: 'One special character (!@#$…)', passed: false },
    ]);
  });

  it.each([
    ['Abcdef1!', true],
    ['Ab1!', false], // too short
    ['abcdef1!', false], // no uppercase
    ['ABCDEF1!', false], // no lowercase
    ['Abcdefg!', false], // no digit
    ['Abcdefg1', false], // no symbol
  ])('isPasswordValid(%s) → %s', (password, valid) => {
    expect(isPasswordValid(password)).toBe(valid);
  });
});
