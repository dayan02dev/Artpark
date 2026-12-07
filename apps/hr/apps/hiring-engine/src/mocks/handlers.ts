/**
 * MSW request handlers.
 *
 * As of 3.A.2, the roles + candidates + auth + `/dashboard/*` endpoints are ALL LIVE on the server, so
 * in DEV the app talks to the real API on :4000 for everything — the browser worker mocks NOTHING now.
 * In TESTS there is no server, so a contract-faithful set (incl. `/dashboard/*`) backs the components.
 *
 *   - `testStatsHandlers` → `/dashboard/stats` + `/dashboard/funnel`. TEST-ONLY (dev uses the real server).
 *   - `testHandlers`      → auth + roles + public roles. TEST-ONLY.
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
  HrLogin,
  ApplicationWithCandidate,
  ApplicationDecision,
  RoleApprovalRound,
  RoleSubmitRequest,
  CandidateComment,
} from '@artpark/shared-types';
import { initialRoles } from './roleData.js';
import { initialApplications, initialSuggestedMatches } from './applicationData.js';

// Seed HR credentials (mirrors server/src/db/seed-data/users.ts + HR_DEV_PASSWORD). Used by the
// TEST-ONLY auth handler (dev hits the real /auth/hr/login).
const HR_EMAIL = 'sumangal@artpark.in';
const HR_PASSWORD = 'artpark-dev';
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
// Seed hiring-manager credentials (CS3; mirrors seed-data/users.ts + HM_DEV_PASSWORD).
const HM_EMAIL = 'nirav@artpark.in';
const HM_PASSWORD = 'artpark-hm';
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

/** Auth + roles + public roles — TEST-ONLY (dev talks to the real server). */
export const testHandlers = [
  // ── POST /auth/hr/login (staff: HR or finance — persona from the user record) ──
  http.post(`${BASE}/auth/hr/login`, async ({ request }) => {
    const { email, password } = (await request.json()) as HrLogin;
    if (email === HR_EMAIL && password === HR_PASSWORD) {
      return HttpResponse.json({
        token: 'mock-hr-jwt',
        expiresAt: '2026-07-16T00:00:00.000Z',
        principal: { persona: 'hr', userId: 'u_hr', capabilities: HR_CAPABILITIES },
      });
    }
    if (email === HM_EMAIL && password === HM_PASSWORD) {
      return HttpResponse.json({
        token: 'mock-hm-jwt',
        expiresAt: '2026-07-16T00:00:00.000Z',
        principal: { persona: 'hiring_manager', userId: 'u_hm', capabilities: HM_CAPABILITIES },
      });
    }
    return envelope('UNAUTHORIZED', 'invalid credentials', 401);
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
