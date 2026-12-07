/**
 * Auth routes: candidate email-OTP, HR staff login, token refresh, and the current principal.
 * All bodies are zod-validated to the contract; /auth/* is rate-limited (429). The OTP + login
 * endpoints are public (`security: []`); refresh + me require a valid token.
 *
 * The DB handle comes from `req.app.locals.db` and `NODE_ENV` from `config` (both set at boot), so
 * the service calls stay pure. Errors are thrown as `ApiError` and rendered by the terminal handler.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type {
  AuthSession as ContractAuthSession,
  Principal as ContractPrincipal,
} from '@artpark/shared-types';
import { config } from '../config.js';
import { ApiError } from '../http/errors.js';
import { validate } from '../http/validate.js';
import { asyncHandler } from '../http/error-middleware.js';
import { rateLimit } from '../http/rate-limit.js';
import { authenticate } from '../auth/authenticate.js';
import {
  staffLogin,
  refreshSession,
  requestCandidateOtp,
  verifyCandidateOtp,
  googleSignIn,
  normalizeEmail,
} from '../services/auth.service.js';

export const authRouter: Router = Router();

// ── zod schemas (mirror the contract) ──
const otpRequestSchema = z.object({ email: z.string().email() }).strict();
const otpVerifySchema = z
  .object({ email: z.string().email(), code: z.string().min(4).max(8) })
  .strict();
const hrLoginSchema = z.object({ email: z.string().email(), password: z.string().min(1) }).strict();
const googleSchema = z.object({ idToken: z.string().min(1) }).strict();

// ── rate limiters (dev-grade; hardened in 4.A.1) ──
// OTP request is keyed by email (+ IP) so one client can't spam a victim's inbox; the others by IP.
const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyFn: (req: Request) => `${req.ip ?? 'ip'}:${normalizeEmail(bodyEmail(req))}`,
});
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });

function bodyEmail(req: Request): string {
  const email = (req.body as { email?: unknown }).email;
  return typeof email === 'string' ? email : '';
}

function db(req: Request) {
  return req.app.locals.db;
}

// POST /auth/candidate/otp/request → { sent, devHint? }
authRouter.post(
  '/auth/candidate/otp/request',
  otpRequestLimiter,
  validate({ body: otpRequestSchema }),
  (req, res) => {
    const { email } = req.body as z.infer<typeof otpRequestSchema>;
    const result = requestCandidateOtp(db(req), email, config.isProduction);
    res.status(200).json(result);
  },
);

// POST /auth/candidate/otp/verify → AuthSession
authRouter.post(
  '/auth/candidate/otp/verify',
  authLimiter,
  validate({ body: otpVerifySchema }),
  (req, res) => {
    const { email, code } = req.body as z.infer<typeof otpVerifySchema>;
    const session: ContractAuthSession = verifyCandidateOtp(db(req), email, code);
    res.status(200).json(session);
  },
);

// POST /auth/hr/login → AuthSession
// Staff login for HR AND finance (contract 1.7.0) — the persona is resolved from the user record,
// so a finance user signing in here receives a finance token. The path keeps its `hr` name for
// contract compatibility; the finance portal reuses it (no new endpoint).
authRouter.post('/auth/hr/login', authLimiter, validate({ body: hrLoginSchema }), (req, res) => {
  const { email, password } = req.body as z.infer<typeof hrLoginSchema>;
  const session: ContractAuthSession = staffLogin(db(req), email, password);
  res.status(200).json(session);
});

// POST /auth/google → AuthSession
// "Sign in with Google": the browser sends the Google ID token; the server verifies it, maps the
// verified email to a persona (staff allowlist → hr, else candidate), and issues our session. Public
// + rate-limited like the other sign-in paths. 503 when Google sign-in isn't configured.
authRouter.post(
  '/auth/google',
  authLimiter,
  validate({ body: googleSchema }),
  asyncHandler(async (req, res) => {
    const { idToken } = req.body as z.infer<typeof googleSchema>;
    const session: ContractAuthSession = await googleSignIn(db(req), idToken);
    res.status(200).json(session);
  }),
);

// POST /auth/refresh → AuthSession (requires a valid token)
authRouter.post('/auth/refresh', authLimiter, authenticate, (req, res) => {
  if (!req.principal) throw ApiError.unauthorized();
  const session: ContractAuthSession = refreshSession(db(req), req.principal);
  res.status(200).json(session);
});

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
