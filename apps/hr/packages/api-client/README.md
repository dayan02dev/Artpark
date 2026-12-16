# @artpark/api-client

The typed fetch client for the ARTPARK API. Sessions B (Talent) and C (Hiring) use this to talk
to the server — every request/response is typed straight from `docs/openapi.yaml` (via
`@artpark/shared-types`), so if the contract changes, your calls stop compiling.

- **Fully typed** — path params, query, request bodies, and responses all inferred from the contract.
- **Errors are returned, not thrown** — every call returns an `ApiResult<T>` you branch on with `.ok`.
- **Framework-agnostic** — plain `fetch` (injectable), so it works in React, tests, or anywhere.

## Create a client

```ts
import { createClient } from '@artpark/api-client';

export const api = createClient({
  baseUrl: import.meta.env.VITE_API_URL, // defaults to http://localhost:4000/api/v1
  getToken: () => authStore.token, // attached as `Authorization: Bearer <token>` (may be async)
  onUnauthorized: () => authStore.signOut(), // refresh hook point — fires on any 401 (real refresh: task 1.A.1)
});
```

All calls return `{ ok, status, data | error }`:

```ts
const res = await api.GET('/health', {});
if (res.ok)
  console.log(res.data.version); //  typed as Health
else console.error(res.error.code); //  typed { code, message } — never thrown
```

## Candidate example — browse FIT-matched roles, then apply

```ts
import { createClient } from '@artpark/api-client';

const api = createClient({ getToken: () => candidateToken });

// FIT-sorted live roles with "why this matches you" reasons
const matches = await api.GET('/roles/matched', {});
if (!matches.ok) return showError(matches.error);
for (const role of matches.data) {
  render(role.title, role.fit.score, role.fit.topReasons); // all typed
}

// Apply with the stored profile — a duplicate returns 409, surfaced as an error result (not thrown)
const applied = await api.POST('/applications', { body: { roleId: 'r01' } });
if (applied.ok) toast('Application submitted');
else if (applied.status === 409) toast('You already applied to this role');
else showError(applied.error);
```

## HR example — post a role, then read FIT-ranked applications

```ts
import { createClient } from '@artpark/api-client';

const api = createClient({ getToken: () => hrToken });

// Create a draft role — the body is typed to the contract (RoleCreate)
const created = await api.POST('/roles', {
  body: {
    title: 'Computer Vision Intern',
    jobFamily: 'Software, AI & Computational Engineering',
    workMode: 'on_site',
    jobType: 'internship',
    experience: 'student_0_1',
  },
});
if (!created.ok) return showError(created.error);

// Applications for a role, FIT-ranked top→bottom (score >= 70 = Matched)
const apps = await api.GET('/roles/{roleId}/applications', {
  params: { path: { roleId: created.data.id }, query: { sort: 'fit' } },
});
if (apps.ok) apps.data.forEach((a) => render(a.candidate?.name, a.fit.score, a.fit.matched));
```

## Single login — sign in through the shared identity API

Both portals sign in against the ARTPARK identity API (the AP_os API over Supabase Auth), then
exchange the Supabase access token for a portal session at `POST /auth/session`:

```ts
import { createClient, createIdentityClient } from '@artpark/api-client';

const api = createClient();
const identity = createIdentityClient({ baseUrl: import.meta.env.VITE_IDENTITY_API_URL }); // default http://localhost:8000

const signedIn = await identity.signInWithPassword(email, password); // or requestOtp + verifyOtp
if (!signedIn.ok) return showError(signedIn.error); // { code, message } — FastAPI shapes normalised
const session = await api.POST('/auth/session', {
  body: { accessToken: signedIn.data.accessToken, portal: 'careers' },
});
```

First sign-in and "forgot password" use `requestOtp(email, app)` + `verifyOtp(email, code)`, then
`setPassword(accessToken, password)` (`checkPasswordRules` / `isPasswordValid` mirror the Supabase
policy). Setting a password revokes every session of the account — sign in again with the new
password and exchange that token. Keep the Supabase tokens in memory only.

## Notes

- **Errors**: `res.error` is the contract envelope's inner `{ code, message }`. A transport failure
  (offline, CORS, non-JSON) is normalized to `{ code: 'NETWORK_ERROR' }` with `status: 0`, so you
  always have exactly one error path. Helpers: `isErr(res)`, `isNetworkError(res)`.
- **Token refresh**: `onUnauthorized` is the seam for it. In v1 it just fires on every 401 (there is
  no auto-retry — the original call still returns the error result). ⚠️ It fires on _any_ 401,
  including `/auth/refresh` and `/auth/me`, so a refresh implementation that itself calls a
  401-capable endpoint must guard against re-entry (e.g. an in-flight flag) to avoid a loop. Task
  1.A.1 wires real refresh/retry through this hook.
- **Advanced**: `api.raw` is the underlying `openapi-fetch` client if you need to add middleware.
- **Operation registry**: `OPERATIONS` lists every v1 operation (method + path); a test fails if it
  drifts from the contract. The v1.1 stub endpoints (interviews/offers/social) are intentionally
  not callable in v1.
