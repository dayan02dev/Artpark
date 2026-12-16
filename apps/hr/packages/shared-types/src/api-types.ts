/**
 * Ergonomic named aliases over the generated OpenAPI types.
 *
 * `openapi-typescript` emits verbose indexed access (`components['schemas']['Role']`). This
 * layer re-exports each schema under a clean name so consumers can write:
 *   `import type { Role, WorkMode } from '@artpark/shared-types';`
 *
 * These are pure `export type` re-exports — erased at compile time, zero runtime cost. The
 * source of truth is `docs/openapi.yaml`; regenerate with `npm run gen:types` and this layer
 * updates automatically (a new schema needs a one-line alias added here — the drift check and
 * type errors will flag anything missing).
 */
import type { components, operations, paths } from './generated/openapi.js';

/** The full generated surface, for advanced/codegen consumers (e.g. the api-client, task 0.A.6). */
export type { components, operations, paths };

/** All response/request schemas, keyed by name. */
export type Schemas = components['schemas'];

// ── primitives / envelope ──
export type Id = Schemas['Id'];
/**
 * The API error ENVELOPE — shape `{ error: { code, message } }` (CLAUDE.md invariant). Aliased
 * from the contract's `Error` to avoid shadowing the JS global `Error`. Note: the `code`/`message`
 * live under `.error`, not on this type directly.
 */
export type ApiError = Schemas['Error'];
export type Timestamp = Schemas['Timestamp'];

// ── auth / personas ──
export type Persona = Schemas['Persona'];
export type Principal = Schemas['Principal'];
export type AuthSession = Schemas['AuthSession'];
export type OtpRequest = Schemas['OtpRequest'];
export type OtpRequestResult = Schemas['OtpRequestResult'];
export type SessionExchange = Schemas['SessionExchange'];
export type HrLogin = Schemas['HrLogin'];
export type HandoffRequest = Schemas['HandoffRequest'];
export type HandoffCode = Schemas['HandoffCode'];
export type HiringAccess = Schemas['HiringAccess'];
export type ApplyPortals = Schemas['ApplyPortals'];
export type HandoffRedeem = Schemas['HandoffRedeem'];
export type HandoffSession = Schemas['HandoffSession'];

// ── taxonomy & role enums ──
export type JobFamily = Schemas['JobFamily'];
export type SubFamily = Schemas['SubFamily'];
export type WorkMode = Schemas['WorkMode'];
export type JobType = Schemas['JobType'];
export type ExperienceBand = Schemas['ExperienceBand'];
export type RoleStatus = Schemas['RoleStatus'];
export type Allocation = Schemas['Allocation'];
export type SalaryBand = Schemas['SalaryBand'];

// ── roles ──
export type RoleJD = Schemas['RoleJD'];
export type CustomQuestionType = Schemas['CustomQuestionType'];
export type CustomQuestion = Schemas['CustomQuestion'];
export type CustomQuestionInput = Schemas['CustomQuestionInput'];
export type CustomAnswer = Schemas['CustomAnswer'];
export type CustomAnswerInput = Schemas['CustomAnswerInput'];
export type Role = Schemas['Role'];
export type RoleCreate = Schemas['RoleCreate'];
export type RoleUpdate = Schemas['RoleUpdate'];
export type RoleTransition = Schemas['RoleTransition'];
export type DraftedSkills = Schemas['DraftedSkills'];
export type GeneratedJd = Schemas['GeneratedJd'];
export type PublicRole = Schemas['PublicRole'];
export type PublishRequest = Schemas['PublishRequest'];
export type PublishResult = Schemas['PublishResult'];
export type MarketingChannel = Schemas['MarketingChannel'];
export type MarketingCopy = Schemas['MarketingCopy'];
export type MarketingPost = Schemas['MarketingPost'];
export type MarketingPostUpdate = Schemas['MarketingPostUpdate'];
export type RoleMarketing = Schemas['RoleMarketing'];

// ── role approval (finance requisition flow, 1.7.0) ──
export type ApprovalDecision = Schemas['ApprovalDecision'];
export type RoleApprovalRound = Schemas['RoleApprovalRound'];
export type RoleApprovalSummary = Schemas['RoleApprovalSummary'];
export type RoleSubmitRequest = Schemas['RoleSubmitRequest'];
export type RoleApprovalRequest = Schemas['RoleApprovalRequest'];
export type ApprovalQueue = Schemas['ApprovalQueue'];
export type ApprovalQueueItem = Schemas['ApprovalQueueItem'];
export type RoleReview = Schemas['RoleReview'];

// ── candidate profile enums ──
export type SearchStatus = Schemas['SearchStatus'];
export type Affiliation = Schemas['Affiliation'];
export type RelocateChoice = Schemas['RelocateChoice'];
export type RemotePreference = Schemas['RemotePreference'];
export type NoticePeriod = Schemas['NoticePeriod'];
export type WorkAuth = Schemas['WorkAuth'];
export type Track = Schemas['Track'];
export type ExperienceLevel = Schemas['ExperienceLevel'];
export type Qualification = Schemas['Qualification'];
export type CompPhilosophy = Schemas['CompPhilosophy'];
export type CtcFirmness = Schemas['CtcFirmness'];
export type OrgPreference = Schemas['OrgPreference'];
export type CandidateStatus = Schemas['CandidateStatus'];

// ── candidates ──
export type CandidateProfile = Schemas['CandidateProfile'];
export type CandidateDraftCreate = Schemas['CandidateDraftCreate'];
export type CandidateStepPatch = Schemas['CandidateStepPatch'];
export type CandidateSummary = Schemas['CandidateSummary'];
export type CandidateComment = Schemas['CandidateComment'];
export type CreateCandidateComment = Schemas['CreateCandidateComment'];
export type InterviewRatings = Schemas['InterviewRatings'];

// ── resume parse (PRE.3) ──
export type ParsedResume = Schemas['ParsedResume'];
export type ParsedResumeExperience = Schemas['ParsedResumeExperience'];
export type ParsedResumeEducation = Schemas['ParsedResumeEducation'];
export type ParsedResumeResult = Schemas['ParsedResumeResult'];
export type ProjectFile = Schemas['ProjectFile'];
export type ResumeFile = Schemas['ResumeFile'];

// ── FIT ──
export type FitDimension = Schemas['FitDimension'];
export type FitBreakdown = Schemas['FitBreakdown'];
export type FitConfig = Schemas['FitConfig'];

// ── applications ──
export type ApplicationStatus = Schemas['ApplicationStatus'];
export type ScoringStatus = Schemas['ScoringStatus'];
export type PipelineStage = Schemas['PipelineStage'];
export type Application = Schemas['Application'];
export type ApplicationWithCandidate = Schemas['ApplicationWithCandidate'];
export type ApplicationCreate = Schemas['ApplicationCreate'];
export type ApplicationDecision = Schemas['ApplicationDecision'];

// ── fit-matched views ──
export type MatchedRole = Schemas['MatchedRole'];
export type SuggestedMatch = Schemas['SuggestedMatch'];
export type CandidateNarrative = Schemas['CandidateNarrative'];
export type CandidateSignal = Schemas['CandidateSignal'];
export type CandidateSignals = Schemas['CandidateSignals'];
export type CandidateProvenance = Schemas['CandidateProvenance'];
export type CandidateFlag = Schemas['CandidateFlag'];

// ── pipeline ──
export type PipelineColumn = Schemas['PipelineColumn'];
export type PipelineBoard = Schemas['PipelineBoard'];
export type PipelineMove = Schemas['PipelineMove'];
export type InterviewSettings = Schemas['InterviewSettings'];

// ── ops ──
export type Health = Schemas['Health'];
export type DashboardStats = Schemas['DashboardStats'];
export type FunnelStageCount = Schemas['FunnelStageCount'];
export type FunnelAnalytics = Schemas['FunnelAnalytics'];
export type TirSummaryItem = Schemas['TirSummaryItem'];
export type StageCounts = Schemas['StageCounts'];
export type PipelineCompanyRow = Schemas['PipelineCompanyRow'];
export type PipelineSummary = Schemas['PipelineSummary'];
export type TimelineBucket = Schemas['TimelineBucket'];
export type ApplicationsTimeline = Schemas['ApplicationsTimeline'];
export type OutboxMessage = Schemas['OutboxMessage'];

/**
 * Compile-time guard: every schema in the contract must have an alias above. If a new schema is
 * added to the contract and regenerated but not aliased here, `AliasedSchemaNames` will be
 * missing that key and this assignment will fail to typecheck.
 */
type AliasedSchemaNames =
  | 'Id'
  | 'Error'
  | 'Timestamp'
  | 'Persona'
  | 'Principal'
  | 'AuthSession'
  | 'OtpRequest'
  | 'OtpRequestResult'
  | 'SessionExchange'
  | 'HrLogin'
  | 'HandoffRequest'
  | 'HandoffCode'
  | 'HiringAccess'
  | 'ApplyPortals'
  | 'HandoffRedeem'
  | 'HandoffSession'
  | 'JobFamily'
  | 'SubFamily'
  | 'WorkMode'
  | 'JobType'
  | 'ExperienceBand'
  | 'RoleStatus'
  | 'Allocation'
  | 'SalaryBand'
  | 'RoleJD'
  | 'CustomQuestionType'
  | 'CustomQuestion'
  | 'CustomQuestionInput'
  | 'CustomAnswer'
  | 'CustomAnswerInput'
  | 'Role'
  | 'RoleCreate'
  | 'RoleUpdate'
  | 'RoleTransition'
  | 'DraftedSkills'
  | 'GeneratedJd'
  | 'PublicRole'
  | 'PublishRequest'
  | 'PublishResult'
  | 'MarketingChannel'
  | 'MarketingCopy'
  | 'MarketingPost'
  | 'MarketingPostUpdate'
  | 'RoleMarketing'
  | 'ApprovalDecision'
  | 'RoleApprovalRound'
  | 'RoleApprovalSummary'
  | 'RoleSubmitRequest'
  | 'RoleApprovalRequest'
  | 'ApprovalQueue'
  | 'ApprovalQueueItem'
  | 'RoleReview'
  | 'SearchStatus'
  | 'Affiliation'
  | 'RelocateChoice'
  | 'RemotePreference'
  | 'NoticePeriod'
  | 'WorkAuth'
  | 'Track'
  | 'ExperienceLevel'
  | 'Qualification'
  | 'CompPhilosophy'
  | 'CtcFirmness'
  | 'OrgPreference'
  | 'CandidateStatus'
  | 'CandidateProfile'
  | 'CandidateDraftCreate'
  | 'CandidateStepPatch'
  | 'CandidateSummary'
  | 'CandidateComment'
  | 'CreateCandidateComment'
  | 'InterviewRatings'
  | 'ParsedResume'
  | 'ParsedResumeExperience'
  | 'ParsedResumeEducation'
  | 'ParsedResumeResult'
  | 'ProjectFile'
  | 'ResumeFile'
  | 'FitDimension'
  | 'FitBreakdown'
  | 'FitConfig'
  | 'ApplicationStatus'
  | 'ScoringStatus'
  | 'PipelineStage'
  | 'Application'
  | 'ApplicationWithCandidate'
  | 'ApplicationCreate'
  | 'ApplicationDecision'
  | 'MatchedRole'
  | 'SuggestedMatch'
  | 'CandidateNarrative'
  | 'CandidateFlag'
  | 'CandidateSignal'
  | 'CandidateSignals'
  | 'CandidateProvenance'
  | 'PipelineColumn'
  | 'PipelineBoard'
  | 'PipelineMove'
  | 'InterviewSettings'
  | 'Health'
  | 'DashboardStats'
  | 'FunnelStageCount'
  | 'FunnelAnalytics'
  | 'TirSummaryItem'
  | 'StageCounts'
  | 'PipelineCompanyRow'
  | 'PipelineSummary'
  | 'TimelineBucket'
  | 'ApplicationsTimeline'
  | 'OutboxMessage';

// If this errors, an alias above is missing (or a schema was renamed in the contract).
type _AssertAllSchemasAliased = keyof Schemas extends AliasedSchemaNames
  ? AliasedSchemaNames extends keyof Schemas
    ? true
    : ['alias without a matching schema', Exclude<AliasedSchemaNames, keyof Schemas>]
  : ['schema without an alias', Exclude<keyof Schemas, AliasedSchemaNames>];
// Internal guard — not exported (kept out of the published surface, mirroring taxonomy.ts).
const _assertAllSchemasAliased: _AssertAllSchemasAliased = true;
void _assertAllSchemasAliased;
