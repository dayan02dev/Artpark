/**
 * Auth routes: the single-login session exchange, hiring-staff sign-in (password + emailed code), token
 * refresh, and the current principal. All bodies are zod-validated to the contract; /auth/* is
 * rate-limited (429). `POST /auth/session` is public (`security: []`) — the caller proves who it is
 * with an ARTPARK identity (Supabase) access token, which the server verifies with Supabase before
 * issuing the portal session. The staff routes are public too. refresh + me require a portal token.
 *
 * The DB handle comes from `req.app.locals.db` (set at boot), so the service calls stay pure. Errors
 * are thrown as `ApiError` and rendered by the terminal handler.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type {
  AuthSession as ContractAuthSession,
  Principal as ContractPrincipal,
} from '@artpark/shared-types';
import { ApiError } from '../http/errors.js';
import { validate } from '../http/validate.js';
import { asyncHandler } from '../http/error-middleware.js';
import { rateLimit } from '../http/rate-limit.js';
import { authenticate } from '../auth/authenticate.js';
import { fetchApplyPortals, fetchIdentityUser } from '../auth/identity.js';
import { findUserById } from '../repositories/users.repo.js';
import { issueHandoff, redeemHandoff } from '../auth/handoff.js';
import {
  exchangeIdentitySession,
  hiringAccessPersona,
  refreshSession,
  requestStaffOtp,
  staffPasswordSignIn,
} from '../services/auth.service.js';

export const authRouter: Router = Router();

// ── zod schemas (mirror the contract) ──
const sessionExchangeSchema = z
  .object({ accessToken: z.string().min(1), portal: z.enum(['careers', 'hiring']) })
  .strict();
const staffLoginSchema = z
  .object({ email: z.string().email(), password: z.string().min(1) })
  .strict();
const staffOtpSchema = z.object({ email: z.string().email() }).strict();
const handoffSchema = z.object({ accessToken: z.string().min(1) }).strict();
const handoffRedeemSchema = z.object({ code: z.string().min(1).max(200) }).strict();

// ── rate limiters (dev-grade, per IP; hardened in 4.A.1) ──
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
// The access probe runs on every apply-portal page load, so it gets its own, larger budget.
const accessLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120 });
// Hand-offs need a live identity token, and a busy office shares one IP: own budget, so sign-in
// attempts can't use up portal switching (or the reverse).
const handoffLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60 });
// The code request is keyed by IP + email so one client can't spam a victim's inbox.
const staffOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyFn: (req: Request) => {
    const email = (req.body as { email?: unknown }).email;
    return `${req.ip ?? 'ip'}:${typeof email === 'string' ? email.trim().toLowerCase() : ''}`;
  },
});

function db(req: Request) {
  return req.app.locals.db;
}

// POST /auth/session → AuthSession
// Single login: Supabase verifies the identity token, then the portal decides the principal (careers →
// candidate, hiring → staff). 401 for a token Supabase rejects; 403/503 come from the service/verifier.
authRouter.post(
  '/auth/session',
  authLimiter,
  validate({ body: sessionExchangeSchema }),
  asyncHandler(async (req, res) => {
    const { accessToken, portal } = req.body as z.infer<typeof sessionExchangeSchema>;
    const identity = await fetchIdentityUser(accessToken);
    if (!identity) throw ApiError.unauthorized('Invalid or expired sign-in');
    const session: ContractAuthSession = exchangeIdentitySession(db(req), identity, portal);
    res.status(200).json(session);
  }),
);

// POST /auth/hr/login → AuthSession
// Hiring-portal email + password: the ARTPARK identity password, else the HR-issued password (which
// issues the member's identity on the way). The persona comes from the staff row.
authRouter.post(
  '/auth/hr/login',
  authLimiter,
  validate({ body: staffLoginSchema }),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof staffLoginSchema>;
    const session: ContractAuthSession = await staffPasswordSignIn(db(req), email, password);
    res.status(200).json(session);
  }),
);

// POST /auth/hr/otp/request → { sent }
// Emails backend-issued staff a 6-digit code (first sign-in / forgotten password). Always 200.
authRouter.post(
  '/auth/hr/otp/request',
  staffOtpLimiter,
  validate({ body: staffOtpSchema }),
  asyncHandler(async (req, res) => {
    const { email } = req.body as z.infer<typeof staffOtpSchema>;
    res.status(200).json(await requestStaffOtp(db(req), email));
  }),
);

// ── hand-off from the central ARTPARK sign-in page (apply.artpark.in) to the hiring portal ──

// POST /auth/handoff → { code, expiresAt }
// The central page signed someone in at the identity API; if that identity is hiring staff, park
// their hiring session under a one-time code. 403 NO_PORTAL_ACCESS otherwise (not audited — the
// central page asks on every sign-in).
authRouter.post(
  '/auth/handoff',
  handoffLimiter,
  validate({ body: handoffSchema }),
  asyncHandler(async (req, res) => {
    const { accessToken } = req.body as z.infer<typeof handoffSchema>;
    const identity = await fetchIdentityUser(accessToken);
    if (!identity) throw ApiError.unauthorized('Invalid or expired sign-in');
    const session = exchangeIdentitySession(db(req), identity, 'hiring', { auditDenial: false });
    res.status(200).json(issueHandoff(session, identity.email.trim().toLowerCase()));
  }),
);

// POST /auth/handoff/access → { persona }
// The apply portals' role switcher asks whether the signed-in identity can enter the hiring portal.
// 403 NO_PORTAL_ACCESS otherwise. Read-only: no link, no audit, no code issued.
authRouter.post(
  '/auth/handoff/access',
  accessLimiter,
  validate({ body: handoffSchema }),
  asyncHandler(async (req, res) => {
    const { accessToken } = req.body as z.infer<typeof handoffSchema>;
    const identity = await fetchIdentityUser(accessToken);
    if (!identity) throw ApiError.unauthorized('Invalid or expired sign-in');
    res.status(200).json({ persona: hiringAccessPersona(db(req), identity) });
  }),
);

// POST /auth/handoff/password → { code, expiresAt }
// The central page's password was refused by the identity API: it may be an HR-issued staff
// password. Same check as POST /auth/hr/login (which issues the identity on the way).
authRouter.post(
  '/auth/handoff/password',
  authLimiter,
  validate({ body: staffLoginSchema }),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof staffLoginSchema>;
    const session = await staffPasswordSignIn(db(req), email, password);
    res.status(200).json(issueHandoff(session, email.trim().toLowerCase()));
  }),
);

// POST /auth/handoff/redeem → { session, email }
// The hiring portal trades a one-time code for the parked session. 401 for an unknown/used/expired code.
authRouter.post(
  '/auth/handoff/redeem',
  handoffLimiter,
  validate({ body: handoffRedeemSchema }),
  (req, res) => {
    const { code } = req.body as z.infer<typeof handoffRedeemSchema>;
    const handoff = redeemHandoff(code);
    if (!handoff)
      throw ApiError.unauthorized('This sign-in link has expired. Please sign in again.');
    res.status(200).json(handoff);
  },
);

// POST /auth/refresh → AuthSession (requires a valid token)
authRouter.post('/auth/refresh', authLimiter, authenticate, (req, res) => {
  if (!req.principal) throw ApiError.unauthorized();
  const session: ContractAuthSession = refreshSession(db(req), req.principal);
  res.status(200).json(session);
});

// GET /auth/apply-portals → { roles }
// The apply staff portals the signed-in hiring member can also open, for the hiring portal's role
// switcher. `[]` for candidates and when the identity API can't say.
authRouter.get(
  '/auth/apply-portals',
  authenticate,
  asyncHandler(async (req, res) => {
    if (!req.principal) throw ApiError.unauthorized();
    const user = req.principal.userId ? findUserById(db(req), req.principal.userId) : undefined;
    res.status(200).json({ roles: user ? await fetchApplyPortals(user.email) : [] });
  }),
);

// GET /auth/me → Principal (requires a valid token)
authRouter.get('/auth/me', authenticate, (req, res) => {
  if (!req.principal) throw ApiError.unauthorized();
  const principal: ContractPrincipal = {
    persona: req.principal.persona,
    capabilities: [...req.principal.capabilities],
    ...(req.principal.candidateId ? { candidateId: req.principal.candidateId } : {}),
    ...(req.principal.userId ? { userId: req.principal.userId } : {}),
  };
  res.status(200).json(principal);
});
