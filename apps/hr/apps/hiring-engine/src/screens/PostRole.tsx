/**
 * PostRole — ported from the v8 hiring `PostRole` (structured JD form + WTW taxonomy dropdowns +
 * live candidate-view preview). Wired to the roles API via `useCreateRole`. The form uses the
 * contract's code enums under v8 display labels (label layer), so what it submits is contract-shaped
 * `RoleCreate`. HR can also draft the whole JD from a prompt (FIN.3) or auto-draft skills (V3.1).
 *
 * Flow (FIN.5): "Submit for finance approval" persists a draft (`POST /roles`) then opens the
 * SubmitForApprovalModal (proposed band + notes) which submits it to finance (`POST /roles/:id/submit`)
 * and returns to the roles list. HR no longer publishes directly — a finance-approved role is
 * published from RoleDetail.
 */
import { useState, useEffect } from 'react';
import { Fragment } from 'react';
import type { Role, JobFamily, GeneratedJd } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import {
  useCreateRole,
  useUpdateRole,
  useRoles,
  useDraftRoleSkills,
  useGenerateJd,
  useGenerateJdFromDoc,
  useSubmitRoleForApproval,
} from '../hooks/useRoles.js';
import { useRole } from '../hooks/useApplications.js';
import { SubmitForApprovalModal } from '../components/SubmitForApprovalModal.js';
import { Layout } from '../components/layout/Layout.js';
import {
  RoleFormFields,
  INITIAL_ROLE_FORM,
  roleToFormData,
  validateRoleForm,
  toRolePayload,
  focusFirstRoleError,
  type RoleFormData,
  type RoleFieldErrors,
  type RequiredRoleKey,
} from '../components/role/roleForm.js';
import { I_ArrowR, I_Sparkles, workModeLabel, jobTypeLabel, experienceLabel } from '../ui/index.js';

/** The page-chrome slots PostRole needs — supplied by the surrounding portal (HR Layout or HM shell). */
export interface PostRoleChromeProps {
  title: string;
  breadcrumb: React.ReactNode;
  action: React.ReactNode;
  children: React.ReactNode;
}

interface PostRoleProps {
  onNav: (view: View) => void;
  /** Optional custom chrome (the HM portal supplies its own shell); defaults to the HR Layout. */
  renderChrome?: (props: PostRoleChromeProps) => React.ReactNode;
  /** Where to go after a successful submit-for-approval (defaults to the HR roles list). */
  onSubmitted?: () => void;
  /** When set, load this saved DRAFT into the form and UPDATE it on save (instead of creating new). */
  editDraftId?: string;
  /** Load a different saved draft into the form (from the "Your saved drafts" list). */
  onEditDraft?: (roleId: string) => void;
}

// The form model + field group live in ../components/role/roleForm (shared with the HR JD editor).
type FormData = RoleFormData;
type FieldErrors = RoleFieldErrors;
const INITIAL = INITIAL_ROLE_FORM;

export function PostRole({
  onNav,
  renderChrome,
  onSubmitted,
  editDraftId,
  onEditDraft,
}: PostRoleProps) {
  const [data, setData] = useState<FormData>(INITIAL);
  const [errors, setErrors] = useState<FieldErrors>({});
  // A create that fails on the server (e.g. a 422 taxonomy/JD error) — surfaced to the user, not swallowed.
  const [submitError, setSubmitError] = useState<string | null>(null);
  const createRole = useCreateRole();
  const updateRole = useUpdateRole();
  // Editing a saved draft: load it once into the form. Also list the caller's own drafts for the picker.
  const editQ = useRole(editDraftId ?? null);
  const draftsQ = useRoles('draft');
  const drafts = (draftsQ.data ?? []).filter((r) => r.id !== editDraftId);
  // When a draft loads (or we switch drafts), hydrate the form from it exactly once per id.
  const [loadedDraftId, setLoadedDraftId] = useState<string | null>(null);
  useEffect(() => {
    if (editDraftId && editQ.data && loadedDraftId !== editDraftId) {
      setData(roleToFormData(editQ.data));
      setErrors({});
      setLoadedDraftId(editDraftId);
    }
    // Leaving edit mode (fresh "Post a Role") resets the hydration guard.
    if (!editDraftId && loadedDraftId !== null) setLoadedDraftId(null);
  }, [editDraftId, editQ.data, loadedDraftId]);
  const draftSkills = useDraftRoleSkills();
  const generateJd = useGenerateJd();
  const generateJdFromDoc = useGenerateJdFromDoc();
  const [jdUploadError, setJdUploadError] = useState<string | null>(null);
  const submitForApproval = useSubmitRoleForApproval();

  // The draft created + awaiting the "submit for finance approval" modal (proposed band + notes).
  const [draftForApproval, setDraftForApproval] = useState<Role | null>(null);

  // AI JD generation (FIN.3): the HR prompt + any taxonomy note + the LLM's SUGGESTED band. The
  // suggested band is display-only context — finance owns the authoritative number, so it is NOT
  // written to the role payload; HR reads it as a market hint when they later set the proposed band.
  const [jdPrompt, setJdPrompt] = useState('');
  const [taxonomyNote, setTaxonomyNote] = useState<string | null>(null);
  const [suggestedBand, setSuggestedBand] = useState<{ min: number; max: number } | null>(null);

  /**
   * Generate a full JD from the prompt and pre-fill the editable form (GUARDRAIL: never auto-saved,
   * never auto-submitted — HR reviews/edits every field). Only fields the model produced are filled;
   * an invalid taxonomy is left BLANK with a note (the server never guesses a family/sub).
   */
  /** Apply a generated/parsed JD onto the editable form (shared by the prompt + document-upload paths).
   *  GUARDRAIL: never auto-saved or auto-submitted — HR/TIR reviews/edits every field before publish. */
  const applyGeneratedJd = (gen: GeneratedJd) => {
    if (gen.source !== 'llm') return; // 'unavailable' → fill the form manually
    setData((d) => ({
      ...d,
      ...(gen.title !== undefined ? { title: gen.title } : {}),
      ...(gen.team !== undefined ? { team: gen.team } : {}),
      ...(gen.location !== undefined ? { location: gen.location } : {}),
      ...(gen.workMode !== undefined ? { workMode: gen.workMode } : {}),
      ...(gen.jobType !== undefined ? { jobType: gen.jobType } : {}),
      ...(gen.experience !== undefined ? { experience: gen.experience } : {}),
      // Taxonomy: only set when the server validated it; blank stays blank to pick.
      jobFamily: gen.jobFamily ?? '',
      subFamily: gen.subFamily ?? '',
      ...(gen.jd?.summary !== undefined ? { summary: gen.jd.summary } : {}),
      ...(gen.jd?.about !== undefined ? { about: gen.jd.about } : {}),
      ...(gen.jd?.doing?.length ? { doing: gen.jd.doing } : {}),
      ...(gen.jd?.looking?.length ? { looking: gen.jd.looking } : {}),
      ...(gen.jd?.nice?.length ? { nice: gen.jd.nice } : {}),
      ...(gen.requiredSkills?.length ? { requiredSkills: gen.requiredSkills } : {}),
      ...(gen.niceToHaveSkills?.length ? { niceToHaveSkills: gen.niceToHaveSkills } : {}),
    }));
    setErrors({});
    setTaxonomyNote(gen.taxonomyNote ?? null);
    setSuggestedBand(gen.suggestedSalaryBand ?? null);
  };

  const handleGenerateJd = () => {
    setTaxonomyNote(null);
    setJdUploadError(null);
    generateJd.mutate({ prompt: jdPrompt.trim() }, { onSuccess: applyGeneratedJd });
  };

  /** Upload an existing JD document (PDF/DOCX) → extract + structure it into the form. */
  const handleUploadJd = (file: File) => {
    setTaxonomyNote(null);
    setJdUploadError(null);
    generateJdFromDoc.mutate(
      { file },
      {
        onSuccess: applyGeneratedJd,
        onError: (err) => setJdUploadError(err.message),
      },
    );
  };

  // Auto-draft skills from the current JD content; pre-fill the two editors (HR edits before publish).
  const handleDraftSkills = () => {
    draftSkills.mutate(
      {
        ...(data.title ? { title: data.title } : {}),
        ...(data.jobFamily ? { jobFamily: data.jobFamily as JobFamily } : {}),
        jd: {
          ...(data.summary ? { summary: data.summary } : {}),
          ...(data.about ? { about: data.about } : {}),
          doing: data.doing.filter((d) => d.trim()),
          looking: data.looking.filter((d) => d.trim()),
          nice: data.nice.filter((d) => d.trim()),
        },
      },
      {
        onSuccess: (drafted) => {
          upd('requiredSkills', drafted.requiredSkills);
          upd('niceToHaveSkills', drafted.niceToHaveSkills);
        },
      },
    );
  };

  // Field-level updates for the AI-generate / draft-skills pre-fill (the field group itself owns the
  // per-field edits via RoleFormFields' onChange).
  const upd = <K extends keyof FormData>(k: K, v: FormData[K]) =>
    setData((d) => ({ ...d, [k]: v }));

  // Clear the given required-field errors as the user fixes them (omit keys, not set undefined —
  // exactOptionalPropertyTypes). Passed to RoleFormFields' onClearError.
  const clearErrors = (...keys: RequiredRoleKey[]) =>
    setErrors((prev) => {
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });

  const submit = (next: (role: Role) => void) => {
    setSubmitError(null);
    const fieldErrors = validateRoleForm(data);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      // Don't silently do nothing — take the user to the first missing field (inline errors show too).
      focusFirstRoleError(fieldErrors);
      return;
    }
    const payload = toRolePayload(data);
    const onError = (e: Error) =>
      setSubmitError(e.message || 'Could not save the role. Please try again.');
    // Editing a saved draft → UPDATE it (PATCH); a fresh post → CREATE it (POST).
    if (editDraftId) {
      updateRole.mutate({ roleId: editDraftId, body: payload }, { onSuccess: next, onError });
    } else {
      createRole.mutate(payload, { onSuccess: next, onError });
    }
  };

  const saving = createRole.isPending || updateRole.isPending;

  // Where "Save draft" / "Submit" land afterwards — the HM portal overrides via onSubmitted.
  const afterSave = () => (onSubmitted ? onSubmitted() : onNav('roles'));

  const action = (
    <Fragment>
      <button className="btn btn-ghost btn-sm" disabled={saving} onClick={() => submit(afterSave)}>
        {editDraftId ? 'Save changes' : 'Save draft'}
      </button>
      {/* TIR workflow (point 1): the TIR publishes the role directly — the modal sets the final band
          then it goes live. No Submit-to-HR gate. */}
      <button
        onClick={() => submit((role) => setDraftForApproval(role))}
        disabled={saving}
        className="btn btn-primary btn-sm"
      >
        {saving ? 'Saving…' : 'Publish role'} <I_ArrowR size={14} />
      </button>
    </Fragment>
  );

  const formBody = (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1280px] grid grid-cols-1 lg:grid-cols-[1fr_440px] gap-6 lg:gap-8 items-start">
      {/* Left: form */}
      <div className="space-y-6">
        {submitError && (
          <div
            className="p-4 rounded-lg border text-[13px]"
            role="alert"
            style={{
              borderColor: 'var(--tone-red-border)',
              background: 'var(--tone-red-bg)',
              color: 'var(--tone-red-text)',
            }}
          >
            {submitError}
          </div>
        )}

        {/* Editing a saved draft — make it obvious the form is pre-filled with an existing draft. */}
        {editDraftId && (
          <div
            className="p-4 rounded-lg border text-[13px] flex items-center justify-between gap-3"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-soft)' }}
          >
            <span style={{ color: 'var(--text-muted)' }}>
              Editing a saved draft{editQ.data?.title ? ` — ${editQ.data.title}` : ''}. Make your
              changes, then <strong style={{ color: 'var(--text)' }}>Save changes</strong> or{' '}
              <strong style={{ color: 'var(--text)' }}>Publish role</strong>.
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm shrink-0"
              onClick={() => onNav('post')}
            >
              Start a new role instead
            </button>
          </div>
        )}

        {/* Your saved drafts — pick one to continue editing + publish later. Only when there are any
            and we're not already editing one. */}
        {!editDraftId && drafts.length > 0 && (
          <div className="p-5 rounded-xl border" style={{ borderColor: 'var(--border)' }}>
            <div
              className="text-[11px] font-bold tracking-[0.18em] mb-3"
              style={{ color: 'var(--text-muted)' }}
            >
              YOUR SAVED DRAFTS
            </div>
            <ul className="space-y-2">
              {drafts.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => onEditDraft?.(d.id)}
                    className="w-full text-left px-3 py-2.5 rounded-md border hover:bg-gray-50 transition flex items-center justify-between gap-3"
                    style={{ borderColor: 'var(--border-soft)' }}
                  >
                    <span className="min-w-0">
                      <span
                        className="block font-semibold text-[13.5px] truncate"
                        style={{ color: 'var(--text)' }}
                      >
                        {d.title || 'Untitled role'}
                      </span>
                      <span className="block text-[11.5px]" style={{ color: 'var(--text-soft)' }}>
                        {[d.team, workModeLabel(d.workMode), experienceLabel(d.experience)]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <span
                      className="text-[12px] font-semibold shrink-0"
                      style={{ color: 'var(--art-blue)' }}
                    >
                      Edit &amp; publish →
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* FIN.3: generate a full JD from a short prompt. Pre-fills the form below; HR edits everything. */}
        <div
          className="p-5 rounded-xl border"
          style={{ borderColor: 'var(--art-blue)', background: 'var(--bg-tint)' }}
        >
          <div
            className="font-display font-semibold text-[14px] mb-1 flex items-center gap-1.5"
            style={{ color: 'var(--art-blue)' }}
          >
            <I_Sparkles size={15} /> Draft this role with AI
          </div>
          <p className="text-[12.5px] mb-3" style={{ color: 'var(--text-muted)' }}>
            Describe the role in a sentence and we’ll draft the whole posting — or upload an
            existing JD document. You can edit every field before you publish it; nothing is saved
            automatically.
          </p>
          <div className="flex gap-2">
            <input
              value={jdPrompt}
              onChange={(e) => setJdPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && jdPrompt.trim().length >= 8 && !generateJd.isPending) {
                  e.preventDefault();
                  handleGenerateJd();
                }
              }}
              placeholder="e.g. senior robotics engineer for the healthcare AI team, 4–7 yrs, hybrid Bangalore"
              aria-label="Describe the role to generate a JD"
              className="flex-1 px-3 py-2.5 text-[13px] border rounded-md bg-white"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            <button
              type="button"
              onClick={handleGenerateJd}
              disabled={generateJd.isPending || jdPrompt.trim().length < 8}
              className="btn btn-primary btn-sm shrink-0"
            >
              {generateJd.isPending ? 'Generating…' : 'Generate JD'}
            </button>
          </div>

          {/* Upload a JD document (PDF/DOCX) instead of the prompt — extracted + structured into the form. */}
          <div className="flex items-center gap-2 mt-3">
            <label
              className="btn btn-ghost btn-sm shrink-0 cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              {generateJdFromDoc.isPending ? 'Reading…' : 'Upload a JD document'}
              <input
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                aria-label="Upload a JD document (PDF or DOCX)"
                disabled={generateJdFromDoc.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadJd(file);
                  e.target.value = ''; // allow re-selecting the same file
                }}
              />
            </label>
            <span className="text-[11.5px]" style={{ color: 'var(--text-soft)' }}>
              PDF or DOCX, up to 5MB
            </span>
          </div>
          {jdUploadError && (
            <div className="mt-2 text-[12px]" style={{ color: 'var(--tone-red-text, #d23b40)' }}>
              {jdUploadError}
            </div>
          )}
          {/* Unavailable (no key / error / timeout) — honest, non-blocking: HR fills the form manually. */}
          {generateJd.data?.source === 'unavailable' && (
            <div className="mt-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
              AI drafting isn’t available right now — please fill in the role below manually.
            </div>
          )}
          {generateJd.isError && (
            <div className="mt-2 text-[12px]" style={{ color: 'var(--art-coral)' }}>
              Couldn’t generate a draft — please fill in the role below manually.
            </div>
          )}
          {generateJd.data?.source === 'llm' && !generateJd.isPending && (
            <div className="mt-2 text-[12px]" style={{ color: 'var(--tone-green-text)' }}>
              Draft generated — review and edit every field below.
            </div>
          )}
          {/* Taxonomy left blank on purpose (never guessed) — prompt HR to pick it. */}
          {taxonomyNote && (
            <div
              className="mt-2 px-3 py-2 rounded-md text-[12px]"
              style={{
                background: 'var(--tone-amber-bg)',
                color: 'var(--tone-amber-text)',
                border: '1px solid var(--tone-amber-border)',
              }}
            >
              {taxonomyNote}
            </div>
          )}
          {/* SUGGESTED band — clearly a suggestion, not a budget. Finance sets the authoritative number. */}
          {suggestedBand && (
            <div className="mt-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
              💡 AI-suggested market band:{' '}
              <span className="font-semibold" style={{ color: 'var(--text)' }}>
                INR {suggestedBand.min}–{suggestedBand.max} LPA
              </span>{' '}
              — a rough hint only. You’ll propose a band and{' '}
              <span className="font-semibold">you set the final number when you submit</span>.
            </div>
          )}
        </div>

        <RoleFormFields
          data={data}
          errors={errors}
          onChange={setData}
          onClearError={clearErrors}
          slots={{
            aboveSkills: (
              <div className="flex items-center gap-3 mb-4">
                <button
                  type="button"
                  onClick={handleDraftSkills}
                  disabled={draftSkills.isPending}
                  className="btn btn-ghost btn-sm"
                >
                  {draftSkills.isPending ? 'Drafting…' : '✨ Draft skills from JD'}
                </button>
                {draftSkills.data && (
                  <span className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
                    Drafted ({draftSkills.data.source === 'llm' ? 'AI' : 'keywords'}) — review
                    below.
                  </span>
                )}
                {draftSkills.isError && (
                  <span className="text-[12px]" style={{ color: 'var(--art-coral)' }}>
                    Couldn’t draft — add skills manually.
                  </span>
                )}
              </div>
            ),
          }}
        />
      </div>

      {/* Right: live preview */}
      <div className="sticky top-[88px]">
        <div
          className="text-[11px] font-bold tracking-[0.2em] mb-3"
          style={{ color: 'var(--text-muted)' }}
        >
          LIVE PREVIEW · CANDIDATE VIEW
        </div>
        <div
          className="bg-white border rounded-xl overflow-hidden"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="p-6">
            <div className="flex items-center gap-2 mb-2">
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center font-display font-semibold text-[12px]"
                style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
              >
                AP
              </div>
              <div className="text-[12px] font-semibold" style={{ color: 'var(--text)' }}>
                ARTPARK @ IISc
              </div>
            </div>
            <h2
              className="font-display text-[22px] leading-tight mb-2"
              style={{ color: 'var(--art-black)' }}
            >
              {data.title || (
                <span style={{ color: 'var(--text-soft)', fontStyle: 'italic' }}>
                  Role title appears here
                </span>
              )}
            </h2>
            <div className="text-[12.5px] mb-3" style={{ color: 'var(--text-muted)' }}>
              {data.location} · {workModeLabel(data.workMode)} · {jobTypeLabel(data.jobType)} ·{' '}
              {experienceLabel(data.experience)}
            </div>
            {data.jobFamily && (
              <div
                className="text-[10.5px] font-bold tracking-wider mb-3"
                style={{ color: 'var(--art-blue)' }}
              >
                {data.jobFamily.toUpperCase()}
              </div>
            )}
            <p className="text-[13px] leading-[1.6] mb-4" style={{ color: 'var(--text)' }}>
              {data.summary || (
                <span style={{ color: 'var(--text-soft)', fontStyle: 'italic' }}>
                  Your one-line summary will appear here.
                </span>
              )}
            </p>

            {data.about && (
              <div className="mb-4">
                <div
                  className="text-[11px] font-bold tracking-wider mb-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  ABOUT THE ROLE
                </div>
                <p className="text-[12.5px] leading-[1.6]" style={{ color: 'var(--text)' }}>
                  {data.about.slice(0, 200)}
                  {data.about.length > 200 && '...'}
                </p>
              </div>
            )}

            {data.doing.some((d) => d.trim()) && (
              <div className="mb-4">
                <div
                  className="text-[11px] font-bold tracking-wider mb-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  WHAT YOU'LL DO
                </div>
                <ul className="space-y-1 text-[12.5px]" style={{ color: 'var(--text)' }}>
                  {data.doing
                    .filter((d) => d.trim())
                    .slice(0, 3)
                    .map((d, i) => (
                      <li key={i} className="flex gap-2 leading-[1.5]">
                        <span
                          className="mt-2 w-1 h-1 rounded-full shrink-0"
                          style={{ background: 'var(--art-blue)' }}
                        />
                        <span>{d}</span>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {data.questions.some((q) => q.label.trim()) && (
              <div className="mb-4">
                <div
                  className="text-[11px] font-bold tracking-wider mb-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  ASKED WHEN APPLYING
                </div>
                <ol
                  className="space-y-1 text-[12.5px] list-decimal pl-4"
                  style={{ color: 'var(--text)' }}
                >
                  {data.questions
                    .filter((q) => q.label.trim())
                    .map((q) => (
                      <li key={q.key} className="leading-[1.5]">
                        {q.label}
                        {q.required && <span style={{ color: 'var(--art-coral)' }}> *</span>}
                      </li>
                    ))}
                </ol>
              </div>
            )}

            <button className="btn btn-primary w-full" disabled>
              Apply with your profile →
            </button>
          </div>
        </div>

        <div
          className="mt-4 p-4 rounded-lg border text-[12.5px]"
          style={{ borderColor: 'var(--art-blue)30', background: 'var(--bg-tint)' }}
        >
          <div
            className="font-semibold mb-1 flex items-center gap-1.5"
            style={{ color: 'var(--art-blue)' }}
          >
            <I_Sparkles size={13} /> Smart matching enabled
          </div>
          <div style={{ color: 'var(--text-muted)' }}>
            We'll suggest candidates from the talent pool whose profiles fit this role.
          </div>
        </div>
      </div>
    </div>
  );

  const pageTitle = editDraftId ? 'Edit draft' : 'Post a new role';
  // Wrap the form in the supplied chrome (HM portal shell) or the default HR Layout.
  const chrome = renderChrome ? (
    renderChrome({
      title: pageTitle,
      breadcrumb: 'Post a Role',
      action,
      children: formBody,
    })
  ) : (
    <Layout
      view="post"
      onNav={onNav}
      title={pageTitle}
      breadcrumb={editDraftId ? 'Dashboard / Post a Role / Edit draft' : 'Dashboard / Post a Role'}
      action={action}
    >
      {formBody}
    </Layout>
  );

  return (
    <>
      {chrome}
      {/* Submit-for-approval modal — collects the proposed band + notes, then routes to finance. */}
      {draftForApproval && (
        <SubmitForApprovalModal
          role={draftForApproval}
          suggestedBand={suggestedBand}
          pending={submitForApproval.isPending}
          error={submitForApproval.error?.message ?? null}
          onCancel={() => setDraftForApproval(null)}
          onSubmit={(proposedBand, notes) => {
            submitForApproval.mutate(
              {
                roleId: draftForApproval.id,
                body: { proposedBand, ...(notes ? { notes } : {}) },
              },
              { onSuccess: afterSave },
            );
          }}
        />
      )}
    </>
  );
}
