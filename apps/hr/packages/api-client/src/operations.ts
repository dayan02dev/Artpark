/**
 * The v1 OPERATION REGISTRY: every operation the client speaks, mapped to its HTTP method + path.
 *
 * This is the single, human-maintained list of what the client covers. `operations.test.ts` diffs
 * it against `docs/openapi.yaml` and FAILS if they drift (a contract op with no registry entry, a
 * phantom/renamed registry entry, or a mismatched method/path). The 5 `*V1_1` stub operations are
 * DELIBERATELY excluded — the client does not call them in v1; the drift test asserts their absence
 * so re-adding one is a conscious change.
 *
 * Types are pinned to the contract: keys must be real `operations` ids and paths must be real
 * `paths` keys (both from `@artpark/shared-types`), so a typo here is a compile error, not a
 * silent bug.
 */
import type { operations, paths } from '@artpark/shared-types';

/** HTTP methods the v1 API uses. */
export type HttpMethod = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** A registry entry: the method + contract path template for one operation. */
export interface OperationInfo {
  method: HttpMethod;
  path: keyof paths;
}

/** Operation ids the client covers (all v1 ops; the 5 v1.1 stubs are excluded). */
export type ClientOperationId = Exclude<
  keyof operations,
  | 'listInterviewsV1_1'
  | 'scheduleInterviewV1_1'
  | 'listOffersV1_1'
  | 'issueOfferV1_1'
  | 'publishSocialV1_1'
>;

/** The registry. Keys are validated against `operations`; paths against `paths`. */
export const OPERATIONS: Readonly<Record<ClientOperationId, OperationInfo>> = {
  // auth
  exchangeSession: { method: 'post', path: '/auth/session' },
  requestStaffOtp: { method: 'post', path: '/auth/hr/otp/request' },
  hrLogin: { method: 'post', path: '/auth/hr/login' },
  createHandoff: { method: 'post', path: '/auth/handoff' },
  createHandoffWithPassword: { method: 'post', path: '/auth/handoff/password' },
  getHiringAccess: { method: 'post', path: '/auth/handoff/access' },
  getApplyPortals: { method: 'get', path: '/auth/apply-portals' },
  redeemHandoff: { method: 'post', path: '/auth/handoff/redeem' },
  refreshToken: { method: 'post', path: '/auth/refresh' },
  getMe: { method: 'get', path: '/auth/me' },
  // roles (HR)
  listRoles: { method: 'get', path: '/roles' },
  createRole: { method: 'post', path: '/roles' },
  getRole: { method: 'get', path: '/roles/{roleId}' },
  updateRole: { method: 'patch', path: '/roles/{roleId}' },
  deleteRole: { method: 'delete', path: '/roles/{roleId}' },
  transitionRole: { method: 'post', path: '/roles/{roleId}/transition' },
  publishRole: { method: 'post', path: '/roles/{roleId}/publish' },
  getRoleMarketing: { method: 'get', path: '/roles/{roleId}/marketing' },
  generateMarketingCopy: { method: 'post', path: '/roles/{roleId}/marketing/generate' },
  saveMarketingPost: { method: 'put', path: '/roles/{roleId}/marketing/{channel}' },
  draftRoleSkills: { method: 'post', path: '/roles/draft-skills' },
  generateJd: { method: 'post', path: '/roles/generate-jd' },
  generateJdFromDocument: { method: 'post', path: '/roles/generate-jd/upload' },
  // roles — HM → HR submit (1.18.0: the approver flow was removed; the ledger read is kept for history)
  submitRoleForApproval: { method: 'post', path: '/roles/{roleId}/submit' },
  listRoleApprovals: { method: 'get', path: '/roles/{roleId}/approvals' },
  // roles (public)
  listPublicRoles: { method: 'get', path: '/public/roles' },
  getPublicRole: { method: 'get', path: '/public/roles/{roleId}' },
  // candidates
  searchCandidatePool: { method: 'get', path: '/candidates' },
  createCandidateDraft: { method: 'post', path: '/candidates' },
  getMyProfile: { method: 'get', path: '/candidates/me' },
  patchProfileStep: { method: 'patch', path: '/candidates/me/steps/{step}' },
  goLive: { method: 'post', path: '/candidates/me/go-live' },
  parseResumeFile: { method: 'post', path: '/candidates/me/resume/parse' },
  parseResumeText: { method: 'post', path: '/candidates/me/resume/parse-text' },
  uploadProjectFile: { method: 'post', path: '/candidates/me/projects/upload' },
  getProjectFile: { method: 'get', path: '/candidates/{candidateId}/projects/{fileId}' },
  getCandidateResume: { method: 'get', path: '/candidates/{candidateId}/resume' },
  listCandidateComments: { method: 'get', path: '/candidates/{candidateId}/comments' },
  createCandidateComment: { method: 'post', path: '/candidates/{candidateId}/comments' },
  deleteCandidateComment: {
    method: 'delete',
    path: '/candidates/{candidateId}/comments/{commentId}',
  },
  requestProfileDeletion: { method: 'post', path: '/candidates/me/delete-request' },
  getPoolCandidate: { method: 'get', path: '/candidates/{candidateId}' },
  // applications
  listAllApplications: { method: 'get', path: '/applications' },
  createApplication: { method: 'post', path: '/applications' },
  listMyApplications: { method: 'get', path: '/applications/me' },
  listRoleApplications: { method: 'get', path: '/roles/{roleId}/applications' },
  exportRoleApplications: { method: 'get', path: '/roles/{roleId}/applications/export' },
  getApplication: { method: 'get', path: '/applications/{applicationId}' },
  decideApplication: { method: 'patch', path: '/applications/{applicationId}' },
  // fit
  listMatchedRoles: { method: 'get', path: '/roles/matched' },
  listSuggestedMatches: { method: 'get', path: '/roles/{roleId}/suggested-matches' },
  getCandidateNarrative: {
    method: 'post',
    path: '/roles/{roleId}/candidates/{candidateId}/narrative',
  },
  getCandidateSignals: { method: 'post', path: '/candidates/{candidateId}/signals' },
  resumeCheck: { method: 'post', path: '/candidates/{candidateId}/resume-check' },
  getFitConfig: { method: 'get', path: '/fit/config' },
  // pipeline
  getPipelineBoard: { method: 'get', path: '/roles/{roleId}/pipeline' },
  movePipelineStage: { method: 'post', path: '/applications/{applicationId}/pipeline' },
  inviteToInterview: {
    method: 'post',
    path: '/applications/{applicationId}/interview-invite',
  },
  getInterviewSettings: { method: 'get', path: '/settings/interview' },
  updateInterviewSettings: { method: 'put', path: '/settings/interview' },
  // ops
  getHealth: { method: 'get', path: '/health' },
  getDashboardStats: { method: 'get', path: '/dashboard/stats' },
  getFunnelAnalytics: { method: 'get', path: '/dashboard/funnel' },
  getTirSummary: { method: 'get', path: '/dashboard/tir-summary' },
  getPipelineSummary: { method: 'get', path: '/dashboard/pipeline-summary' },
  getApplicationsTimeline: { method: 'get', path: '/dashboard/applications-timeline' },
  getOutbox: { method: 'get', path: '/ops/outbox' },
};

/** The v1.1 stub operation ids the client intentionally does NOT cover (asserted by the drift test). */
export const EXCLUDED_V1_1_OPERATIONS = [
  'listInterviewsV1_1',
  'scheduleInterviewV1_1',
  'listOffersV1_1',
  'issueOfferV1_1',
  'publishSocialV1_1',
] as const;
