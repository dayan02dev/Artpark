import { http, HttpResponse } from 'msw';
import type {
  Application,
  AuthSession,
  CandidateProfile,
  OutboxMessage,
  Principal,
  PublicRole,
  SessionExchange,
} from '@artpark/shared-types';
import { IDENTITY_API_URL } from '../lib/apiClient';
import { TEST_PUBLIC_ROLES } from './roles.fixture';

/**
 * TEST-ONLY network stubs. These are NOT the old dev mocks (those stood in for an unbuilt backend
 * and were deleted when 1.A.1/1.A.2 merged). These live under test-support/ and exist only so the
 * component unit tests are hermetic — they never run a real server. They mirror the real endpoints'
 * contract shapes (and, for sign-in, the shared identity API's); integration coverage of the real
 * server lives in the server workspace.
 */

const BASE = '*/api/v1';
const OTP_CODE = '123456';

// Must mirror the server CAN map (server/src/auth/can.ts → CANDIDATE.capabilities).
const CANDIDATE_CAPS = ['apply', 'manage_own_profile'];

function candidatePrincipal(candidateId: string): Principal {
  return { persona: 'candidate', candidateId, capabilities: CANDIDATE_CAPS };
}

function isEmail(v: unknown): v is string {
  return typeof v === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
}

// A minimal stateful candidate profile store so the wizard flow works in tests. `null` = no profile
// yet (GET /candidates/me → 404, the "start the wizard" state). Reset between tests.
let candidateProfile: CandidateProfile | null = null;
export function resetCandidateProfile(): void {
  candidateProfile = null;
}
/** Let a test seed a live profile (e.g. to assert the wizard bounces a live candidate to Browse). */
export function seedCandidateProfile(p: CandidateProfile): void {
  candidateProfile = p;
}

// The candidate's own applications (authenticated apply-with-profile + GET /applications/me). Reset
// between tests. A test can seed rows to drive MyApplications directly.
let myApplications: Application[] = [];
export function resetMyApplications(): void {
  myApplications = [];
}
export function seedMyApplications(apps: Application[]): void {
  myApplications = apps;
}

// The dev outbox (GET /ops/outbox) — mock emails for the DevOutbox viewer test. Reset between tests.
let outbox: OutboxMessage[] = [];
export function resetOutbox(): void {
  outbox = [];
}
export function seedOutbox(messages: OutboxMessage[]): void {
  outbox = messages;
}

// The shared identity API (single login — AP_os over Supabase Auth): email → password (null = never
// set). Any well-formed email can get a code; OTP_CODE verifies it and creates the account without a
// password. RETURNING_EMAIL already has RETURNING_PASSWORD. As in Supabase, setting a password revokes
// every access token issued before it, so exchanging a pre-set-password token gets a 401 here. Reset
// between tests.
export const RETURNING_EMAIL = 'returning@example.com';
export const RETURNING_PASSWORD = 'Returning#2026';
let identityPasswords = new Map<string, string | null>([[RETURNING_EMAIL, RETURNING_PASSWORD]]);
let liveAccessTokens = new Map<string, string>(); // access token → account email
let tokenSeq = 0;
export function resetIdentity(): void {
  identityPasswords = new Map([[RETURNING_EMAIL, RETURNING_PASSWORD]]);
  liveAccessTokens = new Map();
}

/** A verify-otp / sign-in-password response for `email`, registering its access token as live. */
function issueTokens(email: string) {
  tokenSeq += 1;
  const accessToken = `sb-access-${tokenSeq}`;
  liveAccessTokens.set(accessToken, email);
  return {
    access_token: accessToken,
    refresh_token: `sb-refresh-${tokenSeq}`,
    user: { id: `sb_${email}`, email },
  };
}

/** The account behind the request's live bearer token, if any. */
function bearerEmail(request: Request): string | undefined {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  return token ? liveAccessTokens.get(token) : undefined;
}

export const handlers = [
  // ── identity API ──
  http.post(`${IDENTITY_API_URL}/auth/request-otp`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      email?: unknown;
      app?: unknown;
    } | null;
    if (!isEmail(body?.email) || body?.app !== 'careers') {
      return HttpResponse.json(
        { detail: [{ loc: ['body'], msg: 'A valid email and app are required.' }] },
        { status: 422 },
      );
    }
    return HttpResponse.json({
      ok: true,
      message: 'If this email is registered, an OTP has been sent.',
    });
  }),

  http.post(`${IDENTITY_API_URL}/auth/verify-otp`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      email?: unknown;
      token?: unknown;
    } | null;
    const email = body?.email;
    if (!isEmail(email) || body?.token !== OTP_CODE) {
      return HttpResponse.json(
        { error: { code: 'otp_invalid', message: 'Invalid or expired OTP.' } },
        { status: 401 },
      );
    }
    if (!identityPasswords.has(email)) identityPasswords.set(email, null);
    return HttpResponse.json(issueTokens(email));
  }),

  http.post(`${IDENTITY_API_URL}/auth/sign-in-password`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      email?: unknown;
      password?: unknown;
    } | null;
    const email = body?.email;
    const stored = typeof email === 'string' ? identityPasswords.get(email) : undefined;
    if (typeof email !== 'string' || !stored || stored !== body?.password) {
      return HttpResponse.json(
        { error: { code: 'invalid_credentials', message: 'Invalid email or password.' } },
        { status: 401 },
      );
    }
    return HttpResponse.json(issueTokens(email));
  }),

  http.get(`${IDENTITY_API_URL}/auth/me`, ({ request }) => {
    const email = bearerEmail(request);
    if (!email) return HttpResponse.json({ detail: 'Invalid or expired token' }, { status: 401 });
    return HttpResponse.json({
      id: `sb_${email}`,
      email,
      password_set: identityPasswords.get(email) != null,
    });
  }),

  http.post(`${IDENTITY_API_URL}/auth/set-password`, async ({ request }) => {
    const email = bearerEmail(request);
    if (!email) return HttpResponse.json({ detail: 'Invalid or expired token' }, { status: 401 });
    const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
    if (typeof body?.password !== 'string') {
      return HttpResponse.json(
        { detail: [{ loc: ['body', 'password'], msg: 'Field required' }] },
        { status: 422 },
      );
    }
    identityPasswords.set(email, body.password);
    for (const [token, owner] of liveAccessTokens) {
      if (owner === email) liveAccessTokens.delete(token);
    }
    return HttpResponse.json({ ok: true, message: 'Password updated.' });
  }),

  // ── POST /auth/session — a live identity token → the careers (candidate) session ──
  http.post(`${BASE}/auth/session`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as SessionExchange | null;
    if (body?.portal !== 'careers') {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'portal must be careers here.' } },
        { status: 400 },
      );
    }
    if (!liveAccessTokens.has(body.accessToken)) {
      return HttpResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Invalid or expired sign-in' } },
        { status: 401 },
      );
    }
    const session: AuthSession = {
      token: 'test.can_test_1.token',
      expiresAt: '2999-01-01T00:00:00.000Z',
      principal: candidatePrincipal('can_test_1'),
    };
    return HttpResponse.json(session, { status: 200 });
  }),

  // Dev-only outbox viewer source (3.B.1). The real server 404s this in production + redacts OTP bodies.
  http.get(`${BASE}/ops/outbox`, () => HttpResponse.json(outbox, { status: 200 })),

  // ── candidate profile wizard (stateful) ──
  http.get(`${BASE}/candidates/me`, () => {
    if (!candidateProfile) {
      return HttpResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Profile not found.' } },
        { status: 404 },
      );
    }
    return HttpResponse.json(candidateProfile, { status: 200 });
  }),

  http.post(`${BASE}/candidates`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      consent?: boolean;
      firstName?: string;
      lastName?: string;
    } | null;
    if (body?.consent !== true) {
      return HttpResponse.json(
        { error: { code: 'CONSENT_REQUIRED', message: 'DPDP consent is required.' } },
        { status: 400 },
      );
    }
    candidateProfile = {
      id: 'can_test_1',
      status: 'draft',
      consent: true,
      ...(body.firstName ? { firstName: body.firstName } : {}),
      ...(body.lastName ? { lastName: body.lastName } : {}),
    };
    return HttpResponse.json(candidateProfile, { status: 201 });
  }),

  http.patch(`${BASE}/candidates/me/steps/:step`, async ({ request }) => {
    if (!candidateProfile) {
      return HttpResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Profile not found.' } },
        { status: 404 },
      );
    }
    const patch = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    candidateProfile = { ...candidateProfile, ...patch };
    return HttpResponse.json(candidateProfile, { status: 200 });
  }),

  http.post(`${BASE}/candidates/me/go-live`, () => {
    if (!candidateProfile) {
      return HttpResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Profile not found.' } },
        { status: 404 },
      );
    }
    candidateProfile = { ...candidateProfile, status: 'live', profileVersion: 1 };
    return HttpResponse.json(candidateProfile, { status: 200 });
  }),

  // ── résumé parse (PRE.3). A successful (`source:'llm'`) structured parse for the step-4 confirm
  //    screen; the confirm screen NEVER auto-saves it (invariant #4). An `unparsed` response (honest
  //    empty state) is asserted separately with `server.use(...)` in the step-4 test. ──
  http.post(`${BASE}/candidates/me/resume/parse`, () =>
    HttpResponse.json(
      {
        parsed: {
          experience: [
            {
              title: 'ML Engineer',
              company: 'Acme Robotics',
              dates: '2023–now',
              description: 'Perception.',
            },
          ],
          education: [{ degree: 'BTech CS', school: 'IIT Bombay', years: '2016–2020' }],
          skills: ['Python', 'ROS2'],
          summary: 'ML engineer',
          links: ['https://github.com/priya'],
        },
        source: 'llm',
        model: 'test/model',
        // The server stores the uploaded file and returns its ref; the client must persist it so HR/TIR
        // can VIEW the résumé later.
        resumeFile: {
          id: 'rf_test.pdf',
          filename: 'priya.pdf',
          contentType: 'application/pdf',
          size: 12345,
          url: '/candidates/me/resume',
        },
      },
      { status: 200 },
    ),
  ),
  http.post(`${BASE}/candidates/me/resume/parse-text`, () =>
    HttpResponse.json(
      {
        parsed: { experience: [], education: [], skills: ['Python'], summary: '', links: [] },
        source: 'llm',
        model: 'test/model',
      },
      { status: 200 },
    ),
  ),

  // Project file upload (PRE.6) — returns deterministic ProjectFile metadata; the profile is updated
  // separately by the step-6 PATCH.
  http.post(`${BASE}/candidates/me/projects/upload`, () =>
    HttpResponse.json(
      {
        id: 'pf_test.pdf',
        filename: 'demo.pdf',
        contentType: 'application/pdf',
        size: 1024,
        url: '/api/v1/candidates/can_test_1/projects/pf_test.pdf',
      },
      { status: 201 },
    ),
  ),

  // ── authenticated apply-with-profile (2.B.4). Requires a live profile; computes a placeholder real
  // FIT and adds the row to `myApplications`; 409 on a duplicate (candidate already applied to role). ──
  http.post(`${BASE}/applications`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as { roleId?: string } | null;
    if (!body?.roleId) {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'roleId is required.' } },
        { status: 400 },
      );
    }
    if (candidateProfile?.status !== 'live') {
      return HttpResponse.json(
        { error: { code: 'PROFILE_NOT_LIVE', message: 'Make your profile live before applying.' } },
        { status: 422 },
      );
    }
    const role = TEST_PUBLIC_ROLES.find((r) => r.id === body.roleId);
    if (!role) {
      return HttpResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Role not found or not open.' } },
        { status: 404 },
      );
    }
    if (myApplications.some((a) => a.roleId === body.roleId)) {
      return HttpResponse.json(
        { error: { code: 'ALREADY_APPLIED', message: 'You have already applied to this role.' } },
        { status: 409 },
      );
    }
    const application: Application = {
      id: `app_profile_${myApplications.length + 1}`,
      roleId: body.roleId,
      candidateId: 'can_test_1',
      status: 'new',
      scoringStatus: 'complete',
      stage: 'applied',
      fit: {
        score: 82,
        matched: true,
        version: 'fit-v1',
        breakdown: [
          { dimension: 'job_family', earned: 20, max: 20, reason: `Works in ${role.jobFamily}.` },
        ],
        topReasons: [`Works in ${role.jobFamily}, the role's job family.`],
      },
      scoringVersion: 'fit-v1',
      createdAt: '2026-07-15T00:00:00.000Z',
      updatedAt: '2026-07-15T00:00:00.000Z',
    };
    myApplications = [application, ...myApplications];
    return HttpResponse.json(application, { status: 201 });
  }),

  http.get(`${BASE}/applications/me`, () => HttpResponse.json(myApplications, { status: 200 })),

  // GET /roles/matched — signed-in candidate's FIT-sorted roles (2.B.3). Decorates the public roles
  // with a descending FIT + reasons so the matched Browse can render score + "why this matches you".
  http.get(`${BASE}/roles/matched`, () => {
    const items = TEST_PUBLIC_ROLES.map((role, i) => {
      const score = 90 - i * 10; // 90, 80, 70, … deterministic descending spread
      return {
        ...role,
        fit: {
          score,
          matched: score >= 70,
          version: 'fit-v1',
          breakdown: [
            { dimension: 'job_family', earned: 20, max: 20, reason: `Works in ${role.jobFamily}.` },
          ],
          topReasons: [
            `Works in ${role.jobFamily}, the role's job family.`,
            'Open to the ARTPARK track.',
          ],
        },
      };
    });
    return HttpResponse.json(items, { status: 200 });
  }),

  http.get(`${BASE}/public/roles`, ({ request }) => {
    const url = new URL(request.url);
    const jobFamily = url.searchParams.get('jobFamily');
    const workMode = url.searchParams.get('workMode');
    let items: PublicRole[] = TEST_PUBLIC_ROLES;
    if (jobFamily) items = items.filter((r) => r.jobFamily === jobFamily);
    if (workMode) items = items.filter((r) => r.workMode === workMode);
    return HttpResponse.json({ items, total: items.length }, { status: 200 });
  }),

  http.get(`${BASE}/public/roles/:roleId`, ({ params }) => {
    const role = TEST_PUBLIC_ROLES.find((r) => r.id === params['roleId']);
    if (!role) {
      return HttpResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Role not found or not live.' } },
        { status: 404 },
      );
    }
    return HttpResponse.json(role, { status: 200 });
  }),
];
