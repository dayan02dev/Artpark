import { http, HttpResponse } from 'msw';
import type {
  Application,
  AuthSession,
  CandidateProfile,
  OtpRequest,
  OtpRequestResult,
  OtpVerify,
  OutboxMessage,
  Principal,
  PublicRole,
} from '@artpark/shared-types';
import { TEST_PUBLIC_ROLES } from './roles.fixture';

/**
 * TEST-ONLY network stubs. These are NOT the old dev mocks (those stood in for an unbuilt backend
 * and were deleted when 1.A.1/1.A.2 merged). These live under test-support/ and exist only so the
 * component unit tests are hermetic — they never run a real server. They mirror the real endpoints'
 * contract shapes; integration coverage of the real server lives in the server workspace.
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

export const handlers = [
  http.post(`${BASE}/auth/candidate/otp/request`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as OtpRequest | null;
    if (!isEmail(body?.email)) {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'A valid email is required.' } },
        { status: 400 },
      );
    }
    const result: OtpRequestResult = {
      sent: true,
      devHint: 'Dev only: code available at GET /ops/dev/latest-otp?email=.',
    };
    return HttpResponse.json(result, { status: 200 });
  }),

  http.post(`${BASE}/auth/candidate/otp/verify`, async ({ request }) => {
    const body = (await request.json().catch(() => null)) as OtpVerify | null;
    if (!isEmail(body?.email) || typeof body?.code !== 'string') {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Email and code are required.' } },
        { status: 400 },
      );
    }
    if (body.code !== OTP_CODE) {
      return HttpResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'That code is not valid. Try again.' } },
        { status: 401 },
      );
    }
    const principal = candidatePrincipal('can_test_1');
    const session: AuthSession = {
      token: 'test.can_test_1.token',
      expiresAt: '2999-01-01T00:00:00.000Z',
      principal,
    };
    return HttpResponse.json(session, { status: 200 });
  }),

  // Dev-only outbox viewer source (3.B.1). The real server 404s this in production + redacts OTP bodies.
  http.get(`${BASE}/ops/outbox`, () => HttpResponse.json(outbox, { status: 200 })),

  // Dev-only OTP-code seam the SignIn dev hint reads from (`/ops/outbox` redacts OTP bodies now).
  http.get(`${BASE}/ops/dev/latest-otp`, ({ request }) => {
    const email = new URL(request.url).searchParams.get('email');
    if (!isEmail(email)) {
      return HttpResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'A valid email is required.' } },
        { status: 400 },
      );
    }
    return HttpResponse.json({ code: OTP_CODE }, { status: 200 });
  }),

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
