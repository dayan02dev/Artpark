/**
 * RoleDetail — the HR view of one role: a summary card (status, meta, JD summary, family/sub-family)
 * plus two tabs, ported from the v8 RoleDetail. The **Applications** tab is the FIT-ranked
 * ApplicationsReceived list (2.C.1) — highest FIT first, ≥70 shows a Matched chip, profile-incomplete
 * quick-apply rows render honestly and sort last (all decided server-side; we render the order as-is,
 * invariant #3). The **Suggested matches** tab shows a clean "coming with 2.A.3" empty state — no fake
 * data, since matched-pool suggestions are deferred.
 *
 * Application cards review inline (scores/résumé/profile) AND open the full modal via `onOpenCandidate`;
 * a suggested-match card raises `onOpenSuggested`
 * (both open the CandidateModal in the App). The **Suggested matches** tab is now wired to the real
 * `/roles/:id/suggested-matches` endpoint (2.C.2b): pool candidates ≥70 who haven't applied, ranked,
 * with the same FIT card style as Applications. All server state comes from TanStack Query hooks.
 */
import { useState } from 'react';
import type { ApplicationWithCandidate, Role, SuggestedMatch } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { useRole, useRoleApplications, useSuggestedMatches } from '../hooks/useApplications.js';
import { usePublishRole, useUpdateRole, useSubmitRoleForApproval } from '../hooks/useRoles.js';
import { useAuth, isHiringManager } from '../auth/authContext.js';
import { careersUrl } from '../lib/apiClient.js';
import { SubmitForApprovalModal } from '../components/SubmitForApprovalModal.js';
import { ApplicationCard } from '../components/applications/ApplicationCard.js';
import { ExportApplicantsButton } from '../components/applications/ExportApplicantsButton.js';
import { SuggestedMatchCard } from '../components/applications/SuggestedMatchCard.js';
import { RoleJdView } from '../components/role/RoleJdView.js';
import {
  RoleFormFields,
  roleToFormData,
  validateRoleForm,
  toRolePayload,
  focusFirstRoleError,
  type RoleFormData,
  type RoleFieldErrors,
  type RequiredRoleKey,
} from '../components/role/roleForm.js';
import {
  StatusBadge,
  I_MapPin,
  I_FileText,
  I_Sparkles,
  I_External,
  I_Globe,
  I_Edit,
  I_Megaphone,
} from '../ui/index.js';
import { bandLabel, formatDateTime } from './roleFormat.js';
import { workModeLabel, jobTypeLabel, experienceLabel } from '../ui/labels.js';

type Tab = 'applications' | 'matches';

interface RoleDetailProps {
  roleId: string;
  onNav: (view: View) => void;
  onOpenCandidate: (application: ApplicationWithCandidate) => void;
  onOpenSuggested: (match: SuggestedMatch) => void;
  /** Open the Marketing screen for this role (shown on a live role). */
  onMarketRole?: (roleId: string) => void;
  /** Open this role (a draft) in the Post-a-Role form for full editing. */
  onEditDraft?: (roleId: string) => void;
}

export function RoleDetail({
  roleId,
  onNav,
  onOpenCandidate,
  onOpenSuggested,
  onMarketRole,
  onEditDraft,
}: RoleDetailProps) {
  const [tab, setTab] = useState<Tab>('applications');
  const { user } = useAuth();
  // A publish-capable author (the TIR) can publish their own draft directly from this page.
  const canPublishDraft = (user?.capabilities ?? []).includes('publish_website');
  const roleQ = useRole(roleId);
  const appsQ = useRoleApplications(roleId, 'fit');

  const role = roleQ.data;
  // Suggested (pool) matches only make sense once a role is LIVE — a draft/approved role isn't posted
  // yet, so we don't surface pool candidates for it. Gate the tab + its fetch on the live status.
  const showSuggested = role?.status === 'live';
  // The effective tab: never show the matches tab for a non-live role (don't strand the user there).
  const activeTab: Tab = tab === 'matches' && !showSuggested ? 'applications' : tab;
  // Fetch suggested matches only when the matches tab is active AND the role is live (lazy + gated).
  const suggestedQ = useSuggestedMatches(roleId, activeTab === 'matches' && showSuggested);
  const apps = appsQ.data ?? [];
  const suggested = suggestedQ.data ?? [];
  const matchedCount = apps.filter((a) => a.fit.matched).length;

  return (
    <Layout
      view="role-detail"
      onNav={onNav}
      title={role?.title ?? 'Role detail'}
      {...(role
        ? {
            action: (
              <ExportApplicantsButton
                roleId={role.id}
                roleTitle={role.title}
                applicationsCount={apps.length}
              />
            ),
          }
        : {})}
      breadcrumb={
        <button
          onClick={() => onNav('roles')}
          className="hover:underline"
          style={{ color: 'var(--art-blue)' }}
        >
          Jobs Posted
        </button>
      }
    >
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1100px]">
        {roleQ.isError ? (
          <ErrorPanel message="Couldn’t load this role." />
        ) : !role ? (
          <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
            Loading…
          </div>
        ) : (
          <>
            {/* ── role summary ── */}
            <div
              className="bg-white border rounded-xl p-6 mb-6"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-start justify-between gap-6">
                <div className="flex-1">
                  <div
                    className="flex items-center gap-3 mb-3 flex-wrap text-[12.5px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <StatusBadge status={role.status} />
                    {role.location && (
                      <span className="flex items-center gap-1">
                        <I_MapPin size={12} /> {role.location}
                      </span>
                    )}
                    <span>·</span>
                    <span>{workModeLabel(role.workMode)}</span>
                    <span>·</span>
                    <span>{jobTypeLabel(role.jobType)}</span>
                    <span>·</span>
                    <span>{experienceLabel(role.experience)}</span>
                  </div>
                  {role.jd?.summary && (
                    <p className="text-[14px] mb-3" style={{ color: 'var(--text)' }}>
                      {role.jd.summary}
                    </p>
                  )}
                  <div
                    className="text-[11px] font-bold tracking-wider mb-1"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    JOB FAMILY{role.subFamily ? ' · SUB-FAMILY' : ''}
                  </div>
                  <div className="text-[13px]" style={{ color: 'var(--text)' }}>
                    {role.jobFamily}
                    {role.subFamily && (
                      <>
                        {' '}
                        <span style={{ color: 'var(--text-muted)' }}>/</span> {role.subFamily}
                      </>
                    )}
                  </div>
                </div>
                <ApprovalActions
                  role={role}
                  onPublished={() => onNav('roles')}
                  {...(onMarketRole ? { onMarketRole } : {})}
                  {...(onEditDraft ? { onEditDraft } : {})}
                />
              </div>
              {/* 1.18.0 status banners — HR sees where a role is in the HM → HR flow (no approver). */}
              {role.status === 'submitted' && (
                <div
                  className="mt-4 px-4 py-3 rounded-lg text-[13px]"
                  role="status"
                  style={{
                    background: 'var(--tone-amber-bg)',
                    color: 'var(--tone-amber-text)',
                    border: '1px solid var(--tone-amber-border)',
                  }}
                >
                  Submitted by the hiring manager — you can publish it from here.
                </div>
              )}
              {role.status === 'draft' && (
                <div
                  className="mt-4 px-4 py-3 rounded-lg text-[13px]"
                  role="status"
                  style={{
                    background: 'var(--bg-soft)',
                    color: 'var(--text-muted)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {canPublishDraft
                    ? 'Draft — not yet live on the careers site. Edit it below if needed, then use “Publish role” to make it live.'
                    : 'Draft — the hiring manager is still authoring this role. It’ll come to you to publish once they submit it.'}
                </div>
              )}
              {role.status === 'approved' && (
                <div
                  className="mt-4 px-4 py-3 rounded-lg text-[13px]"
                  role="status"
                  style={{
                    background: 'var(--tone-green-bg)',
                    color: 'var(--tone-green-text)',
                    border: '1px solid var(--tone-green-border)',
                  }}
                >
                  Ready to publish — the hiring manager submitted this role. Review the JD, then
                  publish it to the website.
                </div>
              )}
            </div>

            {/* ── full JD (read) + in-place editor (HR owns the JD post-approval) ── */}
            <RoleJdSection role={role} />

            {/* ── tabs ── */}
            <div
              className="border-b flex items-center gap-8 mb-6"
              style={{ borderColor: 'var(--border)' }}
            >
              <TabButton
                active={activeTab === 'applications'}
                onClick={() => setTab('applications')}
                icon={<I_FileText size={14} />}
                label="Applications"
                count={apps.length}
              />
              {/* Suggested (pool) matches are shown only for a LIVE role — not for a draft/approved one. */}
              {showSuggested && (
                <TabButton
                  active={activeTab === 'matches'}
                  onClick={() => setTab('matches')}
                  icon={<I_Sparkles size={14} />}
                  label="Suggested matches"
                  {...(suggestedQ.isSuccess ? { count: suggested.length } : {})}
                />
              )}
            </div>

            {activeTab === 'applications' ? (
              <ApplicationsTab
                apps={apps}
                matchedCount={matchedCount}
                loading={appsQ.isLoading}
                error={appsQ.isError}
                onOpenCandidate={onOpenCandidate}
              />
            ) : (
              <SuggestedMatchesTab
                matches={suggested}
                loading={suggestedQ.isLoading}
                error={suggestedQ.isError}
                onOpenSuggested={onOpenSuggested}
              />
            )}
          </>
        )}
      </div>
    </Layout>
  );
}

/**
 * RoleJdSection — the full role/JD on the HR role-detail page, with in-place editing. HR owns the JD
 * post-approval (CS3): a read view (the shared RoleJdView, same renderer finance uses) flips to the
 * shared RoleFormFields editor (same fields HM authors with — no duplication). Editing is JD/requirements
 * ONLY; the salary band is READ-ONLY here with a "finance owns it" note (a band change is a separate,
 * re-approval-triggering action, deliberately not offered on this screen). Saving a JD edit keeps an
 * approved role approved (CS3.3: JD is non-material) — we surface a save confirmation and refetch.
 *
 * The Edit affordance shows only when the role is HR-editable here — approved or live (a live role's JD
 * edit updates the public posting immediately). Draft/submitted/changes_requested are the HM's to edit.
 */
function RoleJdSection({ role }: { role: Role }) {
  const [editing, setEditing] = useState(false);
  const [data, setData] = useState<RoleFormData>(() => roleToFormData(role));
  const [errors, setErrors] = useState<RoleFieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const update = useUpdateRole();

  const editable = role.status === 'approved' || role.status === 'live';
  const approval = role.latestApproval;

  const clearErrors = (...keys: RequiredRoleKey[]) =>
    setErrors((prev) => {
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });

  const startEdit = () => {
    setData(roleToFormData(role)); // reseed from the freshest role on each open
    setErrors({});
    setSaveError(null);
    setSaved(false);
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setErrors({});
    setSaveError(null);
  };

  const save = () => {
    setSaveError(null);
    const fieldErrors = validateRoleForm(data);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      focusFirstRoleError(fieldErrors);
      return;
    }
    // JD/requirements only — the band is finance-owned and NOT in this payload, so an approved role
    // stays approved (CS3.3: a non-band edit is non-material and never re-triggers approval).
    update.mutate(
      { roleId: role.id, body: toRolePayload(data) },
      {
        onSuccess: () => {
          setEditing(false);
          setSaved(true);
        },
        onError: (e) => setSaveError(e.message || 'Could not save your changes. Please try again.'),
      },
    );
  };

  return (
    <div className="bg-white border rounded-xl p-6 mb-6" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-center justify-between gap-4 mb-4">
        <div className="font-display text-[16px] font-semibold" style={{ color: 'var(--text)' }}>
          Job description
        </div>
        {editable && !editing && (
          <button className="btn btn-ghost btn-sm" onClick={startEdit}>
            <I_Edit size={13} /> Edit JD
          </button>
        )}
      </div>

      {saved && !editing && (
        <div
          className="mb-4 px-4 py-2.5 rounded-lg text-[13px]"
          role="status"
          style={{
            background: 'var(--tone-green-bg)',
            color: 'var(--tone-green-text)',
            border: '1px solid var(--tone-green-border)',
          }}
        >
          Saved.{' '}
          {role.status === 'live'
            ? 'The public posting is updated.'
            : 'The role is still approved — the band is unchanged, so no re-approval is needed.'}
        </div>
      )}

      {editing ? (
        <div className="space-y-6">
          {saveError && (
            <div
              className="p-4 rounded-lg border text-[13px]"
              role="alert"
              style={{
                borderColor: 'var(--tone-red-border)',
                background: 'var(--tone-red-bg)',
                color: 'var(--tone-red-text)',
              }}
            >
              {saveError}
            </div>
          )}

          {/* The band is finance-owned — read-only here, with the guard note. */}
          <div
            className="px-4 py-3 rounded-lg text-[12.5px] leading-[1.55]"
            style={{
              background: 'var(--bg-soft)',
              border: '1px solid var(--border)',
              color: 'var(--text-muted)',
            }}
          >
            <span className="font-semibold" style={{ color: 'var(--text)' }}>
              Compensation band: {bandLabel(role.salaryBand)}
            </span>{' '}
            — set by the hiring manager on submit. It’s read-only in this JD editor; changing the
            band is a separate action.
          </div>

          <RoleFormFields
            data={data}
            errors={errors}
            onChange={setData}
            onClearError={clearErrors}
          />

          <div className="flex items-center gap-2">
            <button className="btn btn-primary btn-sm" disabled={update.isPending} onClick={save}>
              {update.isPending ? 'Saving…' : 'Save changes'}
            </button>
            <button className="btn btn-ghost btn-sm" disabled={update.isPending} onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <RoleJdView role={role} showTitleBlock={false} />

          {/* Approval context — so HR doesn't hunt for why the band is what it is. */}
          {(role.salaryBand || approval?.decidedAt || approval?.financeComments) && (
            <div className="mt-5 pt-5 border-t" style={{ borderColor: 'var(--border-soft)' }}>
              <div
                className="text-[11px] font-bold tracking-wider mb-2"
                style={{ color: 'var(--text-muted)' }}
              >
                COMPENSATION &amp; APPROVAL
              </div>
              <div className="text-[13px] space-y-1" style={{ color: 'var(--text)' }}>
                {role.salaryBand && (
                  <div>
                    Band <span className="font-semibold">{bandLabel(role.salaryBand)}</span>{' '}
                    <span style={{ color: 'var(--text-soft)' }}>(set by hiring manager)</span>
                  </div>
                )}
                {approval?.decision === 'approved' && approval.decidedAt && (
                  <div style={{ color: 'var(--text-muted)' }}>
                    Approved on {formatDateTime(approval.decidedAt)}
                    {approval.roundNumber ? ` (round ${approval.roundNumber})` : ''}.
                  </div>
                )}
                {approval?.financeComments && (
                  <div style={{ color: 'var(--text-muted)' }}>
                    Note: “{approval.financeComments}”
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The status-driven approval actions on the HR role summary (CS3 — HR no longer authors/submits):
 *   • approved → "Publish to website" (the gate: only approved roles publish)
 *   • live → "Live on website" chip
 *   • draft / submitted / changes_requested → nothing actionable for HR (the banner explains the state;
 *     authoring + submission are the hiring manager's).
 */
function ApprovalActions({
  role,
  onPublished,
  onMarketRole,
  onEditDraft,
}: {
  role: Role;
  onPublished: () => void;
  onMarketRole?: (roleId: string) => void;
  onEditDraft?: (roleId: string) => void;
}) {
  const publish = usePublishRole();
  const submitForApproval = useSubmitRoleForApproval();
  const { user } = useAuth();
  const [publishingDraft, setPublishingDraft] = useState(false);
  // "Market this role" is HR-only for now — hidden from TIRs (matches the hidden Marketing sidebar item).
  const showMarket = !isHiringManager(user);
  // A publish-capable author (the TIR) can publish their OWN saved draft from here — the band modal
  // sets the final band, then submitRoleForApproval takes a publish-capable author straight to live.
  const canPublishDraft = (user?.capabilities ?? []).includes('publish_website');

  // A draft the author can publish: offer "Edit" (full form) + "Publish role" (band modal → live).
  if (role.status === 'draft' && canPublishDraft) {
    return (
      <div className="flex items-start gap-1.5 shrink-0">
        {onEditDraft && (
          <button className="btn btn-ghost btn-sm" onClick={() => onEditDraft(role.id)}>
            <I_Edit size={13} /> Edit
          </button>
        )}
        <div className="flex flex-col items-end gap-1.5">
          <button className="btn btn-primary btn-sm" onClick={() => setPublishingDraft(true)}>
            <I_Globe size={14} /> Publish role
          </button>
          {publishingDraft && (
            <SubmitForApprovalModal
              role={role}
              suggestedBand={null}
              pending={submitForApproval.isPending}
              error={submitForApproval.error?.message ?? null}
              onCancel={() => setPublishingDraft(false)}
              onSubmit={(proposedBand, notes) => {
                submitForApproval.mutate(
                  { roleId: role.id, body: { proposedBand, ...(notes ? { notes } : {}) } },
                  {
                    onSuccess: () => {
                      setPublishingDraft(false);
                      onPublished();
                    },
                  },
                );
              }}
            />
          )}
        </div>
      </div>
    );
  }

  if (role.status === 'live' || role.website) {
    return (
      <div className="flex flex-col gap-2 shrink-0">
        {/* Opens the EXACT role live on the careers site (new tab), so the poster can see where it
            published. (The careers page is the talent app at /roles/<id>.) */}
        <a
          href={careersUrl(`/roles/${role.id}`)}
          target="_blank"
          rel="noreferrer"
          className="btn btn-ghost btn-sm"
          title="See this role live on the careers page"
        >
          <I_External size={13} /> Live on website
        </a>
        {onMarketRole && showMarket && (
          <button className="btn btn-primary btn-sm" onClick={() => onMarketRole(role.id)}>
            <I_Megaphone size={13} /> Market this role
          </button>
        )}
      </div>
    );
  }
  if (role.status === 'approved') {
    return (
      <div className="flex flex-col items-end gap-1.5 shrink-0">
        <button
          className="btn btn-green btn-sm"
          disabled={publish.isPending}
          onClick={() =>
            publish.mutate({ roleId: role.id, body: { website: true } }, { onSuccess: onPublished })
          }
        >
          <I_Globe size={14} /> {publish.isPending ? 'Publishing…' : 'Publish to website'}
        </button>
        {publish.isError && (
          <span className="text-[11px]" style={{ color: 'var(--tone-red-text)' }}>
            {publish.error.message}
          </span>
        )}
      </div>
    );
  }
  return null; // draft/submitted/changes_requested → the banner explains; nothing for HR to do here
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count?: number;
}) {
  return (
    <button
      onClick={onClick}
      className={`pb-3 -mb-px relative text-[14px] flex items-center gap-2 ${active ? 'font-semibold' : ''}`}
      style={{ color: active ? 'var(--art-blue)' : 'var(--text-muted)' }}
    >
      {icon} {label}
      {count !== undefined && <span className="opacity-70">· {count}</span>}
      {active && (
        <div
          className="absolute left-0 right-0 -bottom-px h-[2px]"
          style={{ background: 'var(--art-blue)' }}
        />
      )}
    </button>
  );
}

function ApplicationsTab({
  apps,
  matchedCount,
  loading,
  error,
  onOpenCandidate,
}: {
  apps: ApplicationWithCandidate[];
  matchedCount: number;
  loading: boolean;
  error: boolean;
  onOpenCandidate: (a: ApplicationWithCandidate) => void;
}) {
  if (error) return <ErrorPanel message="Couldn’t load applications." />;
  if (loading) {
    return (
      <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
        Loading applications…
      </div>
    );
  }
  if (apps.length === 0) {
    return (
      <div
        className="bg-white border rounded-xl p-12 text-center"
        style={{ borderColor: 'var(--border)' }}
      >
        <I_FileText size={28} className="mx-auto mb-3" style={{ color: 'var(--text-soft)' }} />
        <div className="font-display text-[16px] mb-2" style={{ color: 'var(--art-black)' }}>
          No applications yet.
        </div>
        <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          Applications appear here FIT-ranked as candidates apply.
        </p>
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          <span className="font-semibold" style={{ color: 'var(--text)' }}>
            {apps.length}
          </span>{' '}
          {apps.length === 1 ? 'application' : 'applications'}, ranked by FIT
        </div>
        <div className="flex items-center gap-1 text-[12px]" style={{ color: 'var(--art-green)' }}>
          <I_Sparkles size={12} /> {matchedCount} matched (≥70)
        </div>
      </div>
      <div className="space-y-3">
        {apps.map((a) => (
          <ApplicationCard key={a.id} application={a} onOpen={onOpenCandidate} />
        ))}
      </div>
    </div>
  );
}

/** The Suggested matches tab (2.C.2b): ≥70 pool candidates who haven't applied, ranked, from the API. */
function SuggestedMatchesTab({
  matches,
  loading,
  error,
  onOpenSuggested,
}: {
  matches: SuggestedMatch[];
  loading: boolean;
  error: boolean;
  onOpenSuggested: (m: SuggestedMatch) => void;
}) {
  if (error) return <ErrorPanel message="Couldn’t load suggested matches." />;
  if (loading) {
    return (
      <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
        Finding candidates who fit this role…
      </div>
    );
  }
  if (matches.length === 0) {
    return (
      <div
        className="bg-white border rounded-xl p-12 text-center"
        style={{ borderColor: 'var(--border)' }}
      >
        <I_Sparkles size={28} className="mx-auto mb-3" style={{ color: 'var(--text-soft)' }} />
        <div className="font-display text-[16px] mb-2" style={{ color: 'var(--art-black)' }}>
          No suggested matches yet.
        </div>
        <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          Pool candidates who score ≥70 for this role but haven’t applied will surface here as your
          talent pool grows.
        </p>
      </div>
    );
  }
  return (
    <div>
      <div className="text-[13px] mb-4" style={{ color: 'var(--text-muted)' }}>
        <span className="font-semibold" style={{ color: 'var(--text)' }}>
          {matches.length}
        </span>{' '}
        top pool {matches.length === 1 ? 'candidate' : 'candidates'} who haven’t applied, ranked by
        FIT. Scores within 2 points are shown as a tied band — the order inside a band is not
        meaningful.
      </div>
      {/* TASK 5: clean candidates first; then a separate "Strong fit, but…" section for blocker-flagged
          ones (nothing hidden, the reason is shown). TASK 6: within each section, candidates whose scores
          fall in a 2-pt window are grouped into a tied band rather than implying a strict #1/#2 ranking. */}
      {renderMatchGroup(
        matches.filter((m) => m.group !== 'flagged'),
        null,
        onOpenSuggested,
      )}
      {renderMatchGroup(
        matches.filter((m) => m.group === 'flagged'),
        'Strong fit, but — worth exploring a flag first',
        onOpenSuggested,
      )}
    </div>
  );
}

/** A visual "tied band": consecutive candidates whose scores fall within a 2-point window. */
const TIE_WINDOW = 2;

function tieBands(matches: SuggestedMatch[]): SuggestedMatch[][] {
  const bands: SuggestedMatch[][] = [];
  for (const m of matches) {
    const last = bands[bands.length - 1];
    const score = m.fit?.score ?? 0;
    const bandTop = last ? (last[0]!.fit?.score ?? 0) : null;
    // A candidate joins the current band if it's within TIE_WINDOW of the band's TOP score.
    if (last && bandTop !== null && bandTop - score <= TIE_WINDOW) last.push(m);
    else bands.push([m]);
  }
  return bands;
}

function renderMatchGroup(
  matches: SuggestedMatch[],
  heading: string | null,
  onOpen: (m: SuggestedMatch) => void,
): JSX.Element | null {
  if (matches.length === 0) return null;
  const bands = tieBands(matches);
  return (
    <div className="mb-6">
      {heading && (
        <div
          className="text-[11px] font-bold tracking-[0.15em] mb-3 mt-2 flex items-center gap-2"
          style={{ color: 'var(--tone-amber-fg, #9a6206)' }}
        >
          {heading.toUpperCase()}
        </div>
      )}
      <div className="space-y-3">
        {bands.map((band, i) => (
          <div key={`band-${i}`}>
            {band.length > 1 && (
              <div
                className="text-[10.5px] font-semibold tracking-wider mb-1.5 pl-1"
                style={{ color: 'var(--text-muted)' }}
              >
                TIED —{' '}
                {(band[band.length - 1]!.fit?.score ?? 0) === (band[0]!.fit?.score ?? 0)
                  ? band[0]!.fit?.score
                  : `${band[band.length - 1]!.fit?.score}–${band[0]!.fit?.score}`}{' '}
                · order not meaningful
              </div>
            )}
            <div className="space-y-3">
              {band.map((m) => (
                <SuggestedMatchCard key={m.candidate.id} match={m} onOpen={onOpen} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ErrorPanel({ message }: { message: string }) {
  return (
    <div
      className="bg-white border rounded-xl p-8 text-center"
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="font-display text-[16px] mb-1" style={{ color: 'var(--art-black)' }}>
        {message}
      </div>
      <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
        Please try again in a moment.
      </div>
    </div>
  );
}
