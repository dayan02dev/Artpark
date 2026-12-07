/**
 * FIT-match routes (2.A.3) — the two "who fits what" reads.
 *
 *   • GET /roles/matched                    — candidate: live roles FIT-sorted for ME (my live profile).
 *                                             Gated by `apply` (candidate-only). 422 without a live profile.
 *   • GET /roles/:roleId/suggested-matches  — HR: pool candidates ≥70 for this role who haven't applied,
 *                                             hide-from enforced server-side. Gated by `view_pool`.
 *
 * Both render the frozen scorer's output verbatim (invariant #3). SQL lives in repos, domain rules in
 * the service; errors are thrown as `ApiError` and rendered by the terminal handler.
 *
 * NOTE: `GET /roles/matched` is registered BEFORE any `/roles/:roleId/*` in the router so the literal
 * `matched` segment is never captured as a `:roleId` path param.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type {
  MatchedRole,
  SuggestedMatch,
  CandidateNarrative,
  FitConfig,
} from '@artpark/shared-types';
import type { CandidateProfile, CandidateSignals } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import { ApiError } from '../http/errors.js';
import { listMatchedRoles, listSuggestedMatches } from '../services/matches.service.js';
import { getCandidateNarrative } from '../services/narratives.service.js';
import { getCandidateSignals } from '../services/candidate-signals.service.js';
import { resumeContradictionFlag } from '../services/flags-ai.service.js';
import { findVisibleCandidateForOrg, findCandidateById } from '../repositories/candidates.repo.js';
import { findUserById } from '../repositories/users.repo.js';
import { toContractFitConfig, scoreSuggestedMatchesAi } from '../services/fit/index.js';
import { llmClient } from '../integrations/llm/llm-client.js';
import type { Db } from '../db/index.js';

export const fitRouter: Router = Router();

/** Read a candidate's stored profile for Stage-2 AI scoring (empty object if the row vanished). */
function profileForCandidate(
  database: Db,
  candidateId: string,
): CandidateProfile & { profileVersion?: number } {
  const row = findCandidateById(database, candidateId);
  return row
    ? (JSON.parse(row.profile_json) as CandidateProfile & { profileVersion?: number })
    : ({} as CandidateProfile);
}

const roleIdParams = z.object({ roleId: z.string().min(1) }).strict();
const narrativeParams = z
  .object({ roleId: z.string().min(1), candidateId: z.string().min(1) })
  .strict();
const candidateIdParams = z.object({ candidateId: z.string().min(1) }).strict();
const signalsBody = z.object({ linkedinText: z.string().max(20000).optional() }).strict();

function db(req: Request) {
  return req.app.locals.db;
}

// GET /roles/matched → MatchedRole[] (candidate, FIT-sorted live roles for the caller)
fitRouter.get('/roles/matched', authenticate, requireCapability('apply'), (req, res) => {
  const items: MatchedRole[] = listMatchedRoles(db(req), req.principal!.candidateId!);
  res.status(200).json(items);
});

// GET /roles/:roleId/suggested-matches → SuggestedMatch[] (HR, top-N by v3 FIT, not-applied, hide-from
// enforced). TWO-STAGE: the response is the STAGE-1 ranking (deterministic v3 + cached AI, instant);
// still-provisional items get their AI layer scored in the BACKGROUND (setImmediate, cached) so a
// subsequent load renders the real /100 — exactly like the applications provisional→complete lifecycle.
fitRouter.get(
  '/roles/:roleId/suggested-matches',
  authenticate,
  requireCapability('view_pool'),
  validate({ params: roleIdParams }),
  (req, res) => {
    const database = db(req);
    const roleId = req.params['roleId'] as string;
    const items = listSuggestedMatches(database, req.principal!.userId!, roleId);

    // STAGE 2 (background): fire the AI layer for the top-N items still lacking a complete score. Guarded
    // on the client inside the runner; with no LLM key it's a no-op and the rows simply stay provisional.
    const provisional = items.filter((i) => i.scoringStatus === 'provisional');
    if (provisional.length > 0 && llmClient.enabled) {
      const toScore = provisional.map((i) => ({
        candidateId: i.candidateId,
        profile: profileForCandidate(database, i.candidateId),
      }));
      setImmediate(() => {
        void scoreSuggestedMatchesAi(database, roleId, toScore, llmClient);
      });
    }

    // Contract shape: SuggestedMatch = { candidate, fit }, plus scoringStatus (honest provisional
    // rendering), flags (CONTEXT), and group (clean-first, then "Strong fit, but…").
    const body: SuggestedMatch[] = items.map((i) => ({
      candidate: i.candidate,
      fit: i.fit,
      scoringStatus: i.scoringStatus,
      group: i.group,
      ...(i.flags && i.flags.length > 0 ? { flags: i.flags } : {}),
    }));
    res.status(200).json(body);
  },
);

// GET /fit/config → FitConfig (HR read-only; backs the SettingsPage). The UI never recomputes scores
// with this — it's a transparency view of the frozen weights. Gated by `view_fit_config` (HR).
fitRouter.get('/fit/config', authenticate, requireCapability('view_fit_config'), (_req, res) => {
  const config: FitConfig = toContractFitConfig();
  res.status(200).json(config);
});

// POST /roles/:roleId/candidates/:candidateId/narrative → CandidateNarrative (HR; LLM w/ fallback)
fitRouter.post(
  '/roles/:roleId/candidates/:candidateId/narrative',
  authenticate,
  requireCapability('view_pool'),
  validate({ params: narrativeParams }),
  (req, res, next) => {
    getCandidateNarrative(
      db(req),
      req.principal!.userId ?? null,
      req.params['roleId'] as string,
      req.params['candidateId'] as string,
    )
      .then((result: CandidateNarrative) => res.status(200).json(result))
      .catch(next);
  },
);

// POST /candidates/:candidateId/resume-check → { flag: CandidateFlag | null } (HR; LLM w/ null fallback).
// The one AI candidate flag: does the résumé contradict itself? Lazy (modal-open), fallback-safe, never
// affects the score. Deterministic flags already ride on the application; this is fetched separately.
fitRouter.post(
  '/candidates/:candidateId/resume-check',
  authenticate,
  requireCapability('view_pool'),
  validate({ params: candidateIdParams }),
  (req, res, next) => {
    const candidateId = req.params['candidateId'] as string;
    const reader = findUserById(db(req), req.principal!.userId!);
    const org = reader?.org ?? '__no_org__';
    const candRow = findVisibleCandidateForOrg(db(req), candidateId, org); // hide-from (invariant #6)
    if (!candRow) return next(ApiError.notFound('Candidate not found'));
    const profile = JSON.parse(candRow.profile_json) as CandidateProfile & { skills?: string[] };
    resumeContradictionFlag({ profile })
      .then((flag) => res.status(200).json({ flag }))
      .catch(next);
  },
);

// POST /candidates/:candidateId/signals → CandidateSignals (HR; LLM w/ empty fallback). Role-agnostic
// insights BEYOND the FIT score — never part of the score, never auto-reject. Optional HR-pasted
// LinkedIn text in the body runs the analysis on that content on demand (never cached, never scraped).
fitRouter.post(
  '/candidates/:candidateId/signals',
  authenticate,
  requireCapability('view_pool'),
  validate({ params: candidateIdParams, body: signalsBody }),
  (req, res, next) => {
    const candidateId = req.params['candidateId'] as string;
    // Respect hide-from (invariant #6): resolve the HR reader's org and refuse a candidate hidden
    // from it — the same cross-org wall the pool/suggested-matches enforce (a 404, not a 403, so a
    // hidden candidate is indistinguishable from a missing one).
    const reader = findUserById(db(req), req.principal!.userId!);
    const org = reader?.org ?? '__no_org__';
    const candRow = findVisibleCandidateForOrg(db(req), candidateId, org);
    if (!candRow) return next(ApiError.notFound('Candidate not found'));
    const profile = JSON.parse(candRow.profile_json) as CandidateProfile & { skills?: string[] };
    const profileVersion = candRow.profile_version ?? profile.profileVersion ?? 0;
    const body = req.body as z.infer<typeof signalsBody>;

    getCandidateSignals(db(req), {
      input: { candidateId, profileVersion, profile },
      ...(body.linkedinText !== undefined ? { linkedinText: body.linkedinText } : {}),
      actorUserId: req.principal!.userId ?? null,
    })
      .then((result: CandidateSignals) => res.status(200).json(result))
      .catch(next);
  },
);
