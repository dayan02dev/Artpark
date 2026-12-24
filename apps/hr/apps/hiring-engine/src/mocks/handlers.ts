/**
 * MSW request handlers.
 *
 * As of 3.A.2, the roles + candidates + auth + `/dashboard/*` endpoints are ALL LIVE on the server, so
 * in DEV the app talks to the real API on :4000 for everything — the browser worker mocks NOTHING now.
 * In TESTS there is no server, so a contract-faithful set (incl. `/dashboard/*`) backs the components.
 *
 *   - `testStatsHandlers` → `/dashboard/stats` + `/dashboard/funnel`. TEST-ONLY (dev uses the real server).
 *   - `testHandlers`      → sign-in (`/auth/hr/*` + `/auth/session` + `/auth/handoff/redeem` + the
 *                           shared identity API) + roles + public roles. TEST-ONLY.
 *   - `handlers`          → testStatsHandlers + testHandlers (the node server for Vitest).
 *
 * The dev browser worker was removed in 3.A.2 (the real server owns every endpoint; dev hits :4000).
 *
 * Shapes and status codes match `docs/openapi.yaml`; the error envelope is `{ error: { code, message } }`.
 */
import { http, HttpResponse } from 'msw';
import type {
  Role,
  RoleCreate,
  RoleTransition,
  PublishRequest,
  AuthSession,
  HandoffRedeem,
  SessionExchange,
  HrLogin,
  OtpRequest,
  ApplicationWithCandidate,
  ApplicationDecision,
  RoleApprovalRound,
  RoleSubmitRequest,
  CandidateComment,
} from '@artpark/shared-types';
import { IDENTITY_API_URL } from '../lib/apiClient.js';
import { initialRoles } from './roleData.js';
import { initialApplications, initialSuggestedMatches } from './applicationData.js';

// Seed staff (mirrors server/src/db/seed-data/users.ts). HR and the TIR already have passwords;
// NEW_TIR_EMAIL is staff who has never signed in (no identity account yet).
export const HR_EMAIL = 'sumangal@artpark.in';
export const HR_PASSWORD = 'Sumangal#2026';
const HR_CAPABILITIES = [
  'view_roles',
  'edit_role',
  'transition_role',
  'submit_role',
  'publish_website',
  'view_pool',
  'decide_application',
  'manage_pipeline',
  'view_fit_config',
];
// Seed hiring manager (CS3; mirrors seed-data/users.ts).
export const HM_EMAIL = 'nirav@artpark.in';
export const HM_PASSWORD = 'Nirav#2026';
export const NEW_TIR_EMAIL = 'asha.rao@artpark.in';
// A careers candidate: the same shared identity, but no staff row — the hiring portal refuses it.
export const CANDIDATE_EMAIL = 'priya@example.com';
export const CANDIDATE_PASSWORD = 'Priya#2026';
// A TIR now runs a FULL HR-equivalent portal (data isolation does the scoping server-side), so the
// token carries the whole capability set — mirrors the server CAN map.
const HM_CAPABILITIES = [
  'create_role',
  'view_roles',
  'edit_role',
  'submit_role',
  'transition_role',
  'publish_website',
  'view_pool',
  'decide_application',
  'manage_pipeline',
  'market_role',
  'view_fit_config',
  'comment_candidate',
];

// Absolute base — matches the api-client's absolute base URL (see src/lib/apiClient.ts).
const BASE = 'http://localhost:4000/api/v1';

/** The hiring session issued per staff email (server: the linked users row). */
const STAFF_SESSIONS: Readonly<Record<string, AuthSession>> = {
  [HR_EMAIL]: {
    token: 'mock-hr-jwt',
    expiresAt: '2026-07-16T00:00:00.000Z',
    principal: { persona: 'hr', userId: 'u_hr', capabilities: HR_CAPABILITIES },
  },
  [HM_EMAIL]: {
    token: 'mock-hm-jwt',
    expiresAt: '2026-07-16T00:00:00.000Z',
    principal: { persona: 'hiring_manager', userId: 'u_hm', capabilities: HM_CAPABILITIES },
  },
  [NEW_TIR_EMAIL]: {
    token: 'mock-tir-jwt',
    expiresAt: '2026-07-16T00:00:00.000Z',
    principal: { persona: 'hiring_manager', userId: 'u_tir_new', capabilities: HM_CAPABILITIES },
  },
};

/**
 * The account passwords behind single login (AP_os over Supabase Auth): email → password (null =
 * never set). `POST /auth/hr/login` checks them — the server also accepts the HR-issued password, but
 * the mock keeps one password per account. OTP_CODE verifies any email at the identity API and creates
 * the account without a password. As in Supabase, setting a password revokes every access token issued
 * before it, so exchanging a pre-set-password token gets a 401 from `/auth/session`; the new password
 * then signs in at `/auth/hr/login`. Reset with the mock DB.
 */
const OTP_CODE = '123456';
const initialIdentities = (): Map<string, string | null> =>
  new Map([
    [HR_EMAIL, HR_PASSWORD],
    [HM_EMAIL, HM_PASSWORD],
    [CANDIDATE_EMAIL, CANDIDATE_PASSWORD],
  ]);
let identityPasswords = initialIdentities();
let liveAccessTokens = new Map<string, string>(); // access token → account email
let tokenSeq = 0;
/** Every `POST /auth/hr/login` body, in order (tests assert which password signed in). */
let hrLogins: HrLogin[] = [];

/**
 * The one-time code the central sign-in page parks HR's hiring session under (`/#handoff=<code>`).
 * Single use, like the server's: a second `POST /auth/handoff/redeem` gets the expired-link 401.
 */
export const HR_HANDOFF_CODE = 'mock-handoff-hr';
const initialHandoffs = (): Map<string, string> => new Map([[HR_HANDOFF_CODE, HR_EMAIL]]);
let pendingHandoffs = initialHandoffs(); // code → staff email

/** A verify-otp response for `email`, registering its access token as live. */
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

/** In-memory role + application + approval stores for the TEST handlers, reset via `resetMockDb()`. */
let roles: Role[] = initialRoles();
let applications: ApplicationWithCandidate[] = initialApplications();
let approvals: RoleApprovalRound[] = [];
let seq = 100;
/** In-memory candidate-comment threads (contract 1.14.0), keyed by candidate id. */
const mockComments = new Map<string, CandidateComment[]>();
/** In-memory interview-scheduling settings (contract 1.16.0). */
let mockInterviewSettings = { schedulingUrl: '', message: '' };
/** In-memory per-role marketing posts (contract 1.17.0), keyed by role id → channel → post. */
const mockMarketing = new Map<string, Record<string, unknown>>();

export function resetMockDb(): void {
  identityPasswords = initialIdentities();
  liveAccessTokens = new Map();
  hrLogins = [];
  pendingHandoffs = initialHandoffs();
  roles = initialRoles();
  applications = initialApplications();
  approvals = [];
  seq = 100;
  mockComments.clear();
  mockInterviewSettings = { schedulingUrl: '', message: '' };
  mockMarketing.clear();
}

/** Seed a finance approval round (test convenience). */
export function seedApprovalRound(round: RoleApprovalRound): void {
  approvals = [...approvals, round];
}

/** Snapshot the `POST /auth/hr/login` attempts so far (tests assert against this). */
export function mockHrLogins(): readonly HrLogin[] {
  return hrLogins;
}

/** Snapshot the current mock roles (tests assert against this). */
export function mockRoles(): readonly Role[] {
  return roles;
}

/** Snapshot the current mock applications (tests assert against this). */
export function mockApplications(): readonly ApplicationWithCandidate[] {
  return applications;
}

/** The v1 decision → stage bijection (mirrors the server) for the TEST decision handler. */
const DECISION_STAGE: Record<ApplicationDecision['status'], ApplicationWithCandidate['stage']> = {
  reviewed: 'applied',
  shortlisted: 'shortlisted',
  rejected: 'rejected',
  hired: 'hired',
};

function nextId(): string {
  seq += 1;
  return `r${seq}`;
}

function envelope(code: string, message: string, status: number) {
  return HttpResponse.json({ error: { code, message } }, { status });
}

const NO_HIRING_ACCESS =
  "This account doesn't have access to the hiring portal. Ask ARTPARK HR to add you.";

/** Contract `format: email` check for the `/auth/hr/*` bodies. */
function isEmail(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

const VALID_TRANSITIONS: Record<string, string[]> = {
  draft: ['live', 'closed'],
  live: ['paused', 'closed'],
  paused: ['live', 'closed'],
  closed: [],
};

/**
 * `/dashboard/*` — TEST-ONLY now (the real server owns these as of 3.A.2). Stats derive from the mock
 * role store so counts reflect created/published roles in a test; funnel returns an empty-but-valid
 * shape (component tests only render the tiles, not the funnel numbers). Dev hits the real endpoints.
 */
export const testStatsHandlers = [
  http.get(`${BASE}/dashboard/stats`, () => {
    const source = roles.length ? roles : initialRoles();
    const live = source.filter((r) => r.status === 'live');
    const totalApplications = source.reduce((s, r) => s + (r.applicationsCount ?? 0), 0);
    const matchedApplications = source.reduce((s, r) => s + (r.matchesCount ?? 0), 0);
    return HttpResponse.json({
      jobsLive: live.length,
      totalApplications,
      matchedApplications,
      medianTimeToHireDays: 32,
    });
  }),
  http.get(`${BASE}/dashboard/funnel`, () =>
    HttpResponse.json({
      windowDays: 90,
      totalApplications: 0,
      stages: [
        { stage: 'applied', reached: 0 },
        { stage: 'shortlisted', reached: 0 },
        { stage: 'hired', reached: 0 },
        { stage: 'rejected', reached: 0 },
      ],
      medianTimeToHireDays: null,
    }),
  ),
];

/** Sign-in + roles + public roles — TEST-ONLY (dev talks to the real servers). */
export const testHandlers = [
  // ── GET /auth/apply-portals — the apply staff portals for the role switcher (none by default) ──
  http.get(`${BASE}/auth/apply-portals`, () => HttpResponse.json({ roles: [] })),

  // ── POST /auth/hr/login — staff email + password → the hiring session of its staff row ──
  http.post(`${BASE}/auth/hr/login`, async ({ request }) => {
    const { email, password } = (await request.json()) as Partial<HrLogin>;
    if (!isEmail(email) || typeof password !== 'string' || password === '') {
      return envelope('VALIDATION_ERROR', 'A valid email and password are required.', 400);
    }
    hrLogins = [...hrLogins, { email, password }];
    const account = email.trim().toLowerCase();
    const stored = identityPasswords.get(account);
    if (!stored || stored !== password) {
      return envelope('UNAUTHORIZED', 'Invalid email or password', 401);
    }
    const session = STAFF_SESSIONS[account];
    return session
      ? HttpResponse.json(session)
      : envelope('NO_PORTAL_ACCESS', NO_HIRING_ACCESS, 403);
  }),

  // ── POST /auth/hr/otp/request — always "sent" (the server emails issued staff only) ──
  http.post(`${BASE}/auth/hr/otp/request`, async ({ request }) => {
    const { email } = (await request.json()) as Partial<OtpRequest>;
    if (!isEmail(email)) return envelope('VALIDATION_ERROR', 'A valid email is required.', 400);
    return HttpResponse.json({ sent: true });
  }),

  // ── the shared identity API ──
  http.post(`${IDENTITY_API_URL}/auth/verify-otp`, async ({ request }) => {
    const { email, token } = (await request.json()) as { email?: unknown; token?: unknown };
    if (typeof email !== 'string' || token !== OTP_CODE) {
      return envelope('otp_invalid', 'Invalid or expired OTP.', 401);
    }
    if (!identityPasswords.has(email)) identityPasswords.set(email, null);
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
    const { password } = (await request.json()) as { password?: unknown };
    if (typeof password !== 'string') {
      return HttpResponse.json(
        { detail: [{ loc: ['body', 'password'], msg: 'Field required' }] },
        { status: 422 },
      );
    }
    identityPasswords.set(email, password);
    for (const [token, owner] of liveAccessTokens) {
      if (owner === email) liveAccessTokens.delete(token);
    }
    return HttpResponse.json({ ok: true, message: 'Password updated.' });
  }),

  // ── POST /auth/session — a live identity token → the hiring session of its staff row ──
  http.post(`${BASE}/auth/session`, async ({ request }) => {
    const { accessToken, portal } = (await request.json()) as SessionExchange;
    if (portal !== 'hiring')
      return envelope('VALIDATION_ERROR', 'portal must be hiring here.', 400);
    const email = liveAccessTokens.get(accessToken);
    if (!email) return envelope('UNAUTHORIZED', 'Invalid or expired sign-in', 401);
    const session = STAFF_SESSIONS[email];
    return session
      ? HttpResponse.json(session)
      : envelope('NO_PORTAL_ACCESS', NO_HIRING_ACCESS, 403);
  }),

  // ── POST /auth/handoff/redeem — a one-time code from the central sign-in page → its session ──
  http.post(`${BASE}/auth/handoff/redeem`, async ({ request }) => {
    const { code } = (await request.json()) as Partial<HandoffRedeem>;
    if (typeof code !== 'string' || code === '') {
      return envelope('VALIDATION_ERROR', 'A code is required.', 400);
    }
    const email = pendingHandoffs.get(code);
    pendingHandoffs.delete(code);
    const session = email ? STAFF_SESSIONS[email] : undefined;
    if (!email || !session) {
      return envelope('UNAUTHORIZED', 'This sign-in link has expired. Please sign in again.', 401);
    }
    return HttpResponse.json({ session, email });
  }),

  // ── GET /roles (HR list, optional ?status=) ──
  http.get(`${BASE}/roles`, ({ request }) => {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const items = status ? roles.filter((r) => r.status === status) : roles;
    return HttpResponse.json({ items, total: items.length });
  }),

  // ── POST /roles/draft-skills (V3.1 LLM auto-draft; deterministic stub for tests) ──
  http.post(`${BASE}/roles/draft-skills`, () =>
    HttpResponse.json({
      requiredSkills: ['Python', 'Machine Learning'],
      niceToHaveSkills: ['PyTorch'],
      source: 'fallback',
    }),
  ),

  // ── POST /roles/generate-jd (FIN.3 AI JD generation; unavailable stub for tests) ──
  // Default TEST behaviour mirrors the no-key server: source 'unavailable'. A test can
  // `server.use(...)` an `llm`-source override to exercise the pre-fill path.
  http.post(`${BASE}/roles/generate-jd`, () =>
    HttpResponse.json({ source: 'unavailable', jd: {}, reason: 'no_key' }),
  ),

  // ── POST /roles (create draft) ──
  http.post(`${BASE}/roles`, async ({ request }) => {
    const body = (await request.json()) as RoleCreate;
    if (!body.title || !body.jobFamily) {
      return envelope('VALIDATION_ERROR', 'title and jobFamily are required', 400);
    }
    const now = '2026-07-15T00:00:00.000Z';
    const role: Role = {
      id: nextId(),
      title: body.title,
      ...(body.team !== undefined ? { team: body.team } : {}),
      location: body.location ?? 'Bangalore',
      workMode: body.workMode,
      jobType: body.jobType,
      experience: body.experience,
      jobFamily: body.jobFamily,
      ...(body.subFamily !== undefined ? { subFamily: body.subFamily } : {}),
      status: 'draft',
      ...(body.jd !== undefined ? { jd: body.jd } : {}),
      // Mirror the server: each question gets an id, `required` defaults false.
      ...(body.customQuestions !== undefined
        ? {
            customQuestions: body.customQuestions.map((q, i) => ({
              ...q,
              id: q.id ?? `q_${i + 1}`,
              required: q.required ?? false,
            })),
          }
        : {}),
      website: false,
      applicationsCount: 0,
      matchesCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    roles = [role, ...roles];
    return HttpResponse.json(role, { status: 201 });
  }),

  // ── GET /roles/:id ──
  http.get(`${BASE}/roles/:roleId`, ({ params }) => {
    const role = roles.find((r) => r.id === params['roleId']);
    if (!role) return envelope('NOT_FOUND', 'role not found', 404);
    return HttpResponse.json(role);
  }),

  // ── PATCH /roles/:id — HR edits the JD/requirements (or band). Mirrors the server's narrowed guard
  // (CS3.3): a JD/field edit keeps an approved role approved; ONLY a salary-band change reverts it. ──
  http.patch(`${BASE}/roles/:roleId`, async ({ params, request }) => {
    const role = roles.find((r) => r.id === params['roleId']);
    if (!role) return envelope('NOT_FOUND', 'role not found', 404);
    const body = (await request.json()) as Partial<Role>;
    const bandChanged =
      body.salaryBand !== undefined &&
      JSON.stringify(body.salaryBand) !== JSON.stringify(role.salaryBand);
    Object.assign(role, body);
    if (bandChanged && role.status === 'live') {
      role.status = 'approved'; // 1.18.0: a band change on a live role drops it back to ready-to-publish
    }
    return HttpResponse.json(role);
  }),

  // ── DELETE /roles/:id — permanent delete (distinct from close). Returns 204, no body. ──
  http.delete(`${BASE}/roles/:roleId`, ({ params }) => {
    const i = roles.findIndex((r) => r.id === params['roleId']);
    if (i === -1) return envelope('NOT_FOUND', 'role not found', 404);
    roles.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  // ── POST /roles/:id/transition ──
  http.post(`${BASE}/roles/:roleId/transition`, async ({ params, request }) => {
    const role = roles.find((r) => r.id === params['roleId']);
    if (!role) return envelope('NOT_FOUND', 'role not found', 404);
    const { to } = (await request.json()) as RoleTransition;
    if (to === 'submitted' || to === 'approved') {
      return envelope('INVALID_TRANSITION', `${to} is reserved for v1.1`, 422);
    }
    if (!VALID_TRANSITIONS[role.status]?.includes(to)) {
      return envelope('INVALID_TRANSITION', `cannot move ${role.status} → ${to}`, 422);
    }
    role.status = to;
    role.website = to === 'live';
    return HttpResponse.json(role);
  }),

  // ── POST /roles/:id/publish (website-only in v1; any social → 422) ──
  http.post(`${BASE}/roles/:roleId/publish`, async ({ params, request }) => {
    const role = roles.find((r) => r.id === params['roleId']);
    if (!role) return envelope('NOT_FOUND', 'role not found', 404);
    const body = (await request.json()) as PublishRequest;
    if (body.website !== true) {
      return envelope('VALIDATION_ERROR', 'website must be true in v1', 400);
    }
    const social = body.social;
    if (social && (social.linkedin || social.twitter)) {
      return envelope('INVALID_CHANNEL', 'social publishing is v1.1', 422);
    }
    role.status = 'live';
    role.website = true;
    // Mirror the server: the public link is the RELATIVE, role-id-keyed path (the UI makes it absolute
    // against the careers site via careersUrl()).
    return HttpResponse.json({ role, publicUrl: `/roles/${role.id}` });
  }),

  // ── GET /roles/:id/approvals (round history — kept for HR/HM; empty for post-1.18.0 roles) ──
  http.get(`${BASE}/roles/:roleId/approvals`, ({ params }) => {
    const roleId = params['roleId'] as string;
    if (!roles.find((r) => r.id === roleId)) return envelope('NOT_FOUND', 'role not found', 404);
    return HttpResponse.json(approvals.filter((a) => a.roleId === roleId));
  }),

  // ── POST /roles/:id/submit (TIR workflow point 1: the TIR publishes directly — role lands `live` +
  //    website on; the band they enter is authoritative; no HR handoff) ──
  http.post(`${BASE}/roles/:roleId/submit`, async ({ params, request }) => {
    const role = roles.find((r) => r.id === params['roleId']);
    if (!role) return envelope('NOT_FOUND', 'role not found', 404);
    const body = (await request.json()) as RoleSubmitRequest;
    role.status = 'live';
    role.website = true;
    if (body.proposedBand) role.salaryBand = body.proposedBand;
    return HttpResponse.json(role);
  }),

  // ── GET /public/roles/:id (public preview) ──
  http.get(`${BASE}/public/roles/:roleId`, ({ params }) => {
    const role = roles.find((r) => r.id === params['roleId']);
    if (!role || (role.status !== 'live' && role.status !== 'draft')) {
      return envelope('NOT_FOUND', 'role not found', 404);
    }
    const { applicationsCount: _a, matchesCount: _m, website: _w, status: _s, ...pub } = role;
    return HttpResponse.json({ ...pub, postedAt: role.createdAt });
  }),

  // ── GET /applications (HR GLOBAL, FIT-ranked, paginated; CS2.6) ──
  http.get(`${BASE}/applications`, ({ request }) => {
    const url = new URL(request.url);
    const sort = url.searchParams.get('sort') ?? 'fit';
    const roleId = url.searchParams.get('roleId');
    const status = url.searchParams.get('status');
    const limit = Number(url.searchParams.get('limit') ?? '100');
    const offset = Number(url.searchParams.get('offset') ?? '0');
    let items = [...applications];
    if (roleId) items = items.filter((a) => a.roleId === roleId);
    if (status) items = items.filter((a) => a.status === status);
    items.sort((a, b) => {
      const ai = a.fit.profileIncomplete ? 1 : 0;
      const bi = b.fit.profileIncomplete ? 1 : 0;
      if (ai !== bi) return ai - bi;
      if (sort === 'recent') return b.createdAt < a.createdAt ? -1 : 1;
      return b.fit.score - a.fit.score;
    });
    const total = items.length;
    return HttpResponse.json({ items: items.slice(offset, offset + limit), total });
  }),

  // ── GET /roles/:id/applications (HR FIT-ranked; profile-incomplete rows sort last) ──
  http.get(`${BASE}/roles/:roleId/applications`, ({ params, request }) => {
    const roleId = params['roleId'] as string;
    if (!roles.find((r) => r.id === roleId)) return envelope('NOT_FOUND', 'role not found', 404);
    const url = new URL(request.url);
    const sort = url.searchParams.get('sort') ?? 'fit';
    const status = url.searchParams.get('status');
    let items = applications.filter((a) => a.roleId === roleId);
    if (status) items = items.filter((a) => a.status === status);
    // Incomplete rows always last; then by fit (desc) or recency.
    items = [...items].sort((a, b) => {
      const ai = a.fit.profileIncomplete ? 1 : 0;
      const bi = b.fit.profileIncomplete ? 1 : 0;
      if (ai !== bi) return ai - bi;
      if (sort === 'recent') return b.createdAt < a.createdAt ? -1 : 1;
      return b.fit.score - a.fit.score;
    });
    return HttpResponse.json(items);
  }),

  // ── GET /roles/:id/suggested-matches (HR ≥70 pool, not applied, ranked) ──
  http.get(`${BASE}/roles/:roleId/suggested-matches`, ({ params }) => {
    const roleId = params['roleId'] as string;
    if (!roles.find((r) => r.id === roleId)) return envelope('NOT_FOUND', 'role not found', 404);
    return HttpResponse.json(
      [...initialSuggestedMatches()].sort((a, b) => b.fit.score - a.fit.score),
    );
  }),

  // ── POST /roles/:id/candidates/:id/narrative (AI summary; template in tests, no key) ──
  http.post(`${BASE}/roles/:roleId/candidates/:candidateId/narrative`, ({ params }) => {
    if (!roles.find((r) => r.id === params['roleId']))
      return envelope('NOT_FOUND', 'role not found', 404);
    // Default TEST behaviour mirrors the no-key server: the deterministic template fallback. A test
    // can `server.use(...)` an llm-source override to exercise the "AI-GENERATED" label.
    return HttpResponse.json({
      narrative: 'Strong job-family and skills alignment for this role (score 96/100).',
      source: 'template',
      cached: false,
    });
  }),

  // ── POST /candidates/:id/signals (HR signals panel; empty unavailable in tests, no key) ──
  http.post(`${BASE}/candidates/:candidateId/signals`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { linkedinText?: string };
    // Default TEST behaviour mirrors the no-key server: an empty unavailable set (never an error). A
    // test can `server.use(...)` an override to return real signals.
    return HttpResponse.json({
      signals: [],
      source: 'unavailable',
      usedLinkedinText: !!body?.linkedinText,
    });
  }),

  // ── candidate comments (contract 1.14.0) — an in-memory thread per candidate for tests ──
  http.get(`${BASE}/candidates/:candidateId/comments`, ({ params }) => {
    const cid = String(params['candidateId']);
    const items = (mockComments.get(cid) ?? [])
      .slice()
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return HttpResponse.json({ items, total: items.length });
  }),
  http.post(`${BASE}/candidates/:candidateId/comments`, async ({ params, request }) => {
    const cid = String(params['candidateId']);
    const { body } = (await request.json().catch(() => ({}))) as { body?: string };
    if (!body || body.trim() === '') return envelope('VALIDATION_ERROR', 'body required', 400);
    const comment = {
      id: `cmt_${(mockComments.get(cid)?.length ?? 0) + 1}`,
      candidateId: cid,
      authorId: 'hr_test',
      authorName: 'HR Tester',
      authorInitials: 'HT',
      authorColor: '#3213b7',
      body: body.trim(),
      createdAt: new Date().toISOString(),
      canDelete: true,
    };
    mockComments.set(cid, [...(mockComments.get(cid) ?? []), comment]);
    return HttpResponse.json(comment, { status: 201 });
  }),
  http.delete(`${BASE}/candidates/:candidateId/comments/:commentId`, ({ params }) => {
    const cid = String(params['candidateId']);
    const commentId = String(params['commentId']);
    mockComments.set(
      cid,
      (mockComments.get(cid) ?? []).filter((c) => c.id !== commentId),
    );
    return new HttpResponse(null, { status: 204 });
  }),

  // ── interview scheduling (contract 1.16.0) — settings + invite ──
  http.get(`${BASE}/settings/interview`, () => HttpResponse.json(mockInterviewSettings)),
  http.put(`${BASE}/settings/interview`, async ({ request }) => {
    const b = (await request.json().catch(() => ({}))) as {
      schedulingUrl?: string;
      message?: string;
    };
    mockInterviewSettings = {
      schedulingUrl: (b.schedulingUrl ?? '').trim(),
      message: (b.message ?? '').trim(),
    };
    return HttpResponse.json(mockInterviewSettings);
  }),
  // ── marketing / syndication (contract 1.17.0) ──
  http.get(`${BASE}/roles/:roleId/marketing`, ({ params }) => {
    const rid = String(params['roleId']);
    const role = roles.find((r) => r.id === rid);
    if (!role) return envelope('NOT_FOUND', 'role not found', 404);
    if (role.status !== 'live') return envelope('ROLE_NOT_LIVE', 'not live', 422);
    const saved = mockMarketing.get(rid) ?? {};
    const posts = (['linkedin', 'naukri', 'indeed'] as const).map((channel) => {
      const p = saved[channel];
      return (
        p ?? {
          channel,
          copy: '',
          posted: false,
          postedById: null,
          postedByName: null,
          postedAt: null,
        }
      );
    });
    return HttpResponse.json({
      roleId: rid,
      roleTitle: role.title,
      publicUrl: `/roles/${rid}`,
      posts,
    });
  }),
  http.post(`${BASE}/roles/:roleId/marketing/generate`, async ({ params, request }) => {
    const rid = String(params['roleId']);
    const { channel } = (await request.json().catch(() => ({}))) as { channel?: string };
    return HttpResponse.json({
      channel: channel ?? 'linkedin',
      copy: `Draft post for ${channel ?? 'linkedin'} — apply at /roles/${rid}`,
      source: 'template',
      publicUrl: `/roles/${rid}`,
    });
  }),
  http.put(`${BASE}/roles/:roleId/marketing/:channel`, async ({ params, request }) => {
    const rid = String(params['roleId']);
    const channel = String(params['channel']);
    const { copy, posted } = (await request.json().catch(() => ({}))) as {
      copy?: string;
      posted?: boolean;
    };
    const post = {
      channel,
      copy: copy ?? '',
      posted: posted ?? false,
      postedById: posted ? 'hr_test' : null,
      postedByName: posted ? 'HR Tester' : null,
      postedAt: posted ? new Date().toISOString() : null,
    };
    const forRole = mockMarketing.get(rid) ?? {};
    forRole[channel] = post;
    mockMarketing.set(rid, forRole);
    return HttpResponse.json(post);
  }),

  http.post(`${BASE}/applications/:applicationId/interview-invite`, ({ params }) => {
    const app = applications.find((a) => a.id === params['applicationId']);
    if (!app) return envelope('NOT_FOUND', 'application not found', 404);
    if (app.status !== 'shortlisted') return envelope('NOT_SHORTLISTED', 'not shortlisted', 422);
    app.stage = 'interviewing';
    const { candidate: _c, ...application } = app;
    return HttpResponse.json({
      application,
      schedulingUrl: mockInterviewSettings.schedulingUrl || null,
    });
  }),

  // ── GET /candidates/:id/resume — tests have no résumé on file → 404 (ResumeViewer shows "none") ──
  http.get(`${BASE}/candidates/:candidateId/resume`, () =>
    envelope('NOT_FOUND', 'résumé not found', 404),
  ),

  // ── POST /candidates/:id/resume-check — AI résumé flag; none in tests (fallback-safe) ──
  http.post(`${BASE}/candidates/:candidateId/resume-check`, () =>
    HttpResponse.json({ flag: null }),
  ),

  // ── PATCH /applications/:id (HR decision — status + stage in sync) ──
  http.patch(`${BASE}/applications/:applicationId`, async ({ params, request }) => {
    const app = applications.find((a) => a.id === params['applicationId']);
    if (!app) return envelope('NOT_FOUND', 'application not found', 404);
    const { status } = (await request.json()) as ApplicationDecision;
    const stage = DECISION_STAGE[status];
    if (!stage) return envelope('VALIDATION_ERROR', `invalid decision ${String(status)}`, 400);
    app.status = status;
    app.stage = stage;
    app.updatedAt = '2026-07-15T00:00:00.000Z';
    const { candidate: _c, ...application } = app;
    return HttpResponse.json(application);
  }),
];

/** Full set for the Vitest node server (no real server in tests). */
export const handlers = [...testStatsHandlers, ...testHandlers];
