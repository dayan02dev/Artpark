/**
 * roleForm — the ONE shared model + field group for authoring/editing a role's JD & requirements.
 * Extracted from PostRole so BOTH the HM/HR create flow (PostRole) and the HR post-approval JD editor
 * (RoleDetail) render the SAME structured fields — no duplication, no third variant. The salary band
 * is deliberately NOT part of this model: it's the finance-owned PACKAGE (create sets a proposed band
 * separately via the submit flow; HR editing an approved role must not touch it here).
 *
 * The model is the contract's code enums under v8 display labels (the label layer lives in ui/). It
 * yields a contract-shaped payload (`toRolePayload`) usable as both `RoleCreate` (minus the band, which
 * the caller adds) and `RoleUpdate` (JD/requirements only).
 */
import { useMemo, useState } from 'react';
import { JOB_FAMILIES } from '@artpark/shared-types';
import type {
  Role,
  WorkMode,
  JobType,
  ExperienceBand,
  JobFamily,
  SubFamily,
} from '@artpark/shared-types';
import { FormSection, FieldRow, BulletEditor } from '../form/FormPrimitives.js';
import {
  QuestionsEditor,
  questionsToDrafts,
  draftsToQuestions,
  validateQuestions,
  type QuestionDraft,
} from './QuestionsEditor.js';
import { WORK_MODE_OPTIONS, JOB_TYPE_OPTIONS, EXPERIENCE_BAND_OPTIONS } from '../../ui/index.js';

export interface RoleFormData {
  title: string;
  jobFamily: string;
  subFamily: string;
  location: string;
  workMode: WorkMode;
  jobType: JobType;
  experience: ExperienceBand;
  team: string;
  summary: string;
  about: string;
  doing: string[];
  looking: string[];
  nice: string[];
  requiredSkills: string[];
  niceToHaveSkills: string[];
  /** Application questions candidates answer when applying (contract CustomQuestion). */
  questions: QuestionDraft[];
}

export const INITIAL_ROLE_FORM: RoleFormData = {
  title: '',
  jobFamily: '',
  subFamily: '',
  location: 'Bangalore',
  workMode: 'hybrid',
  jobType: 'full_time',
  experience: '3_6',
  team: '',
  summary: '',
  about: '',
  doing: ['', '', ''],
  looking: ['', '', ''],
  nice: [''],
  requiredSkills: [],
  niceToHaveSkills: [],
  questions: [],
};

/** Seed the form model FROM an existing role (the HR edit flow). Empty bullet lists get one blank row
 *  so the editor always shows an add-able line. */
export function roleToFormData(role: Role): RoleFormData {
  const jd = role.jd ?? {};
  const orBlank = (xs?: string[]) => (xs && xs.length ? xs : ['']);
  return {
    title: role.title,
    jobFamily: role.jobFamily,
    subFamily: role.subFamily ?? '',
    location: role.location ?? 'Bangalore',
    workMode: role.workMode,
    jobType: role.jobType,
    experience: role.experience,
    team: role.team ?? '',
    summary: jd.summary ?? '',
    about: jd.about ?? '',
    doing: orBlank(jd.doing),
    looking: orBlank(jd.looking),
    nice: orBlank(jd.nice),
    requiredSkills: role.requiredSkills ?? [],
    niceToHaveSkills: role.niceToHaveSkills ?? [],
    questions: questionsToDrafts(role.customQuestions),
  };
}

/** The required fields, in the order they appear on the form (drives "scroll to the FIRST missing"). */
export const REQUIRED_ROLE_FIELDS = [
  { key: 'title', id: 'f-title', label: 'Role title' },
  { key: 'summary', id: 'f-summary', label: 'One-line summary' },
  { key: 'jobFamily', id: 'f-family', label: 'Job Family' },
  { key: 'subFamily', id: 'f-subfamily', label: 'Sub-Family' },
  { key: 'questions', id: 'f-questions', label: 'Application questions' },
] as const;

export type RequiredRoleKey = (typeof REQUIRED_ROLE_FIELDS)[number]['key'];
export type RoleFieldErrors = Partial<Record<RequiredRoleKey, string>>;

/** Validate the required fields. Returns errors keyed by field (empty = valid). */
export function validateRoleForm(data: RoleFormData): RoleFieldErrors {
  const next: RoleFieldErrors = {};
  if (!data.title.trim()) next.title = 'A role title is required.';
  if (!data.summary.trim()) next.summary = 'A one-line summary is required (it leads the posting).';
  if (!data.jobFamily) next.jobFamily = 'Select a Job Family.';
  else if (!data.subFamily) next.subFamily = 'Select a Sub-Family.';
  const questionsError = validateQuestions(data.questions);
  if (questionsError) next.questions = questionsError;
  return next;
}

/** The role's non-package fields as a contract-shaped payload — usable as `RoleUpdate` (JD/requirements
 *  only) or, with a proposed band added by the caller, as the JD half of `RoleCreate`. */
export function toRolePayload(data: RoleFormData) {
  return {
    title: data.title,
    ...(data.team ? { team: data.team } : {}),
    location: data.location,
    workMode: data.workMode,
    jobType: data.jobType,
    experience: data.experience,
    jobFamily: data.jobFamily as JobFamily,
    ...(data.subFamily ? { subFamily: data.subFamily as SubFamily } : {}),
    jd: {
      summary: data.summary,
      ...(data.about ? { about: data.about } : {}),
      doing: data.doing.filter((d) => d.trim()),
      looking: data.looking.filter((d) => d.trim()),
      nice: data.nice.filter((d) => d.trim()),
    },
    ...(data.requiredSkills.length ? { requiredSkills: data.requiredSkills } : {}),
    ...(data.niceToHaveSkills.length ? { niceToHaveSkills: data.niceToHaveSkills } : {}),
    // Always sent (even empty) so removing the last question on an edit clears them server-side.
    customQuestions: draftsToQuestions(data.questions),
  };
}

/** Focus + scroll the first required field that has an error (feature-detects scrollIntoView for jsdom). */
export function focusFirstRoleError(errors: RoleFieldErrors): void {
  const first = REQUIRED_ROLE_FIELDS.find((f) => errors[f.key]);
  if (!first) return;
  const el = document.getElementById(first.id);
  if (!el) return;
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  el.focus({ preventScroll: true });
}

/**
 * The shared structured field group: basics + WTW taxonomy + about + the three bullet sections + skills.
 * A controlled component — the host owns the `data`/`errors` state and provides `onChange`. `slots`
 * lets a host inject extra affordances at known points (e.g. PostRole's "✨ Draft skills from JD" and
 * the AI-generate panel) without this file knowing about them.
 */
export function RoleFormFields({
  data,
  errors,
  onChange,
  onClearError,
  slots,
}: {
  data: RoleFormData;
  errors: RoleFieldErrors;
  onChange: (next: RoleFormData) => void;
  /** Clear the given required-field errors as soon as the user fixes them (optional; no-op if omitted). */
  onClearError?: (...keys: RequiredRoleKey[]) => void;
  slots?: {
    /** Rendered at the very top of the field group (PostRole's AI JD-generate panel). */
    top?: React.ReactNode;
    /** Rendered inside the skills section, above the chip editors (PostRole's "Draft skills" button). */
    aboveSkills?: React.ReactNode;
  };
}): JSX.Element {
  const clear = (...keys: RequiredRoleKey[]) => onClearError?.(...keys);
  const upd = <K extends keyof RoleFormData>(k: K, v: RoleFormData[K]) =>
    onChange({ ...data, [k]: v });
  const updArr = (k: 'doing' | 'looking' | 'nice', i: number, v: string) =>
    onChange({ ...data, [k]: data[k].map((x, idx) => (idx === i ? v : x)) });
  const addArr = (k: 'doing' | 'looking' | 'nice') => onChange({ ...data, [k]: [...data[k], ''] });
  const removeArr = (k: 'doing' | 'looking' | 'nice', i: number) =>
    onChange({ ...data, [k]: data[k].filter((_, idx) => idx !== i) });

  const selectedFamily = useMemo(
    () => JOB_FAMILIES.find((f) => f.family === data.jobFamily),
    [data.jobFamily],
  );

  const inputCls =
    'w-full px-4 py-2.5 text-[14px] border rounded-md focus:outline-none focus:border-gray-400';
  const selectCls = 'w-full px-4 py-2.5 text-[14px] border rounded-md bg-white';
  const borderStyle = { borderColor: 'var(--border)' } as const;

  return (
    <>
      {slots?.top}

      {/* Basics */}
      <FormSection title="The role" subtitle="Title, one-line hook, and where it sits.">
        <div className="space-y-4">
          <FieldRow label="Role title" required htmlFor="f-title" error={errors.title}>
            <input
              id="f-title"
              value={data.title}
              onChange={(e) => {
                upd('title', e.target.value);
                if (errors.title) clear('title');
              }}
              placeholder="e.g. Senior Robotics Engineer"
              aria-invalid={errors.title ? true : undefined}
              className={inputCls}
              style={borderStyle}
            />
          </FieldRow>
          <FieldRow label="One-line summary" required htmlFor="f-summary" error={errors.summary}>
            <input
              id="f-summary"
              value={data.summary}
              onChange={(e) => {
                upd('summary', e.target.value);
                if (errors.summary) clear('summary');
              }}
              placeholder="What’s this role about, in 1–2 sentences?"
              aria-invalid={errors.summary ? true : undefined}
              className={inputCls}
              style={borderStyle}
            />
          </FieldRow>
          <div className="grid grid-cols-2 gap-4">
            <FieldRow label="Team" htmlFor="f-team">
              <input
                id="f-team"
                value={data.team}
                onChange={(e) => upd('team', e.target.value)}
                placeholder="e.g. Healthcare AI"
                className={inputCls}
                style={borderStyle}
              />
            </FieldRow>
            <FieldRow label="Location" htmlFor="f-location">
              <input
                id="f-location"
                value={data.location}
                onChange={(e) => upd('location', e.target.value)}
                className={inputCls}
                style={borderStyle}
              />
            </FieldRow>
            <FieldRow label="Work mode" htmlFor="f-workmode">
              <select
                id="f-workmode"
                value={data.workMode}
                onChange={(e) => upd('workMode', e.target.value as WorkMode)}
                className={selectCls}
                style={borderStyle}
              >
                {WORK_MODE_OPTIONS.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </FieldRow>
            <FieldRow label="Job type" htmlFor="f-jobtype">
              <select
                id="f-jobtype"
                value={data.jobType}
                onChange={(e) => upd('jobType', e.target.value as JobType)}
                className={selectCls}
                style={borderStyle}
              >
                {JOB_TYPE_OPTIONS.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </FieldRow>
            <FieldRow label="Experience" htmlFor="f-exp">
              <select
                id="f-exp"
                value={data.experience}
                onChange={(e) => upd('experience', e.target.value as ExperienceBand)}
                className={selectCls}
                style={borderStyle}
              >
                {EXPERIENCE_BAND_OPTIONS.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </FieldRow>
          </div>
        </div>
      </FormSection>

      {/* WTW taxonomy */}
      <FormSection
        title="Job family & sub-discipline"
        subtitle="From the ARTPARK Skills Architecture (WTW). Drives matching."
      >
        <FieldRow label="Job Family" required htmlFor="f-family" error={errors.jobFamily}>
          <select
            id="f-family"
            value={data.jobFamily}
            onChange={(e) => {
              onChange({ ...data, jobFamily: e.target.value, subFamily: '' });
              clear('jobFamily', 'subFamily');
            }}
            aria-invalid={errors.jobFamily ? true : undefined}
            className={selectCls}
            style={borderStyle}
          >
            <option value="">Select a Job Family...</option>
            {JOB_FAMILIES.map((f) => (
              <option key={f.family} value={f.family}>
                {f.family}
              </option>
            ))}
          </select>
        </FieldRow>
        {selectedFamily && (
          <div className="mt-4">
            <FieldRow label="Sub-Family" required htmlFor="f-subfamily" error={errors.subFamily}>
              <select
                id="f-subfamily"
                value={data.subFamily}
                onChange={(e) => {
                  upd('subFamily', e.target.value);
                  if (errors.subFamily) clear('subFamily');
                }}
                aria-invalid={errors.subFamily ? true : undefined}
                className={selectCls}
                style={borderStyle}
              >
                <option value="">Select a Sub-Family...</option>
                {selectedFamily.subs.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </FieldRow>
          </div>
        )}
      </FormSection>

      <FormSection
        title="About the role"
        subtitle="A few paragraphs in the founder/recruiter’s own voice."
      >
        <textarea
          rows={5}
          value={data.about}
          onChange={(e) => upd('about', e.target.value)}
          placeholder="Describe the role, the team, the problem space, and the impact in 2-3 paragraphs."
          aria-label="About the role"
          className="w-full px-4 py-3 text-[14px] border rounded-md focus:outline-none focus:border-gray-400"
          style={borderStyle}
        />
      </FormSection>

      <FormSection
        title="What you'll do"
        subtitle="Concrete responsibilities. 4–6 bullets is the sweet spot."
      >
        <BulletEditor
          items={data.doing}
          onChange={(i, v) => updArr('doing', i, v)}
          onAdd={() => addArr('doing')}
          onRemove={(i) => removeArr('doing', i)}
          placeholder="e.g. Train and deploy deep learning models on real clinical datasets."
          ariaLabel="Responsibility"
        />
      </FormSection>

      <FormSection
        title="What we're looking for"
        subtitle="Required experience, skills, qualifications."
      >
        <BulletEditor
          items={data.looking}
          onChange={(i, v) => updArr('looking', i, v)}
          onAdd={() => addArr('looking')}
          onRemove={(i) => removeArr('looking', i)}
          placeholder="e.g. 3+ years of Python and PyTorch in production."
          ariaLabel="Requirement"
        />
      </FormSection>

      <FormSection
        title="Nice to have"
        subtitle="Optional. Things that would be a plus but aren’t required."
      >
        <BulletEditor
          items={data.nice}
          onChange={(i, v) => updArr('nice', i, v)}
          onAdd={() => addArr('nice')}
          onRemove={(i) => removeArr('nice', i)}
          placeholder="e.g. Prior medical imaging experience."
          ariaLabel="Nice to have"
        />
      </FormSection>

      <FormSection
        title="Skills for matching (FIT)"
        subtitle="Drives the FIT skills score. Auto-draft from the JD, then edit before you publish."
      >
        {slots?.aboveSkills}
        <SkillChips
          label="Required skills"
          skills={data.requiredSkills}
          onChange={(v) => upd('requiredSkills', v)}
        />
        <div className="mt-4">
          <SkillChips
            label="Nice-to-have skills"
            skills={data.niceToHaveSkills}
            onChange={(v) => upd('niceToHaveSkills', v)}
          />
        </div>
      </FormSection>

      <FormSection
        title="Application questions"
        subtitle="Questions every candidate answers when they click Apply — descriptive or with options. Questions marked “Must answer” block the application until answered."
      >
        <QuestionsEditor
          drafts={data.questions}
          onChange={(questions) => {
            upd('questions', questions);
            if (errors.questions) clear('questions');
          }}
          error={errors.questions}
        />
      </FormSection>
    </>
  );
}

function SkillChips({
  label,
  skills,
  onChange,
}: {
  label: string;
  skills: string[];
  onChange: (skills: string[]) => void;
}) {
  const [entry, setEntry] = useState('');
  const add = () => {
    const v = entry.trim();
    if (v && !skills.includes(v)) onChange([...skills, v]);
    setEntry('');
  };
  return (
    <div>
      <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div className="flex flex-wrap gap-2 mb-2">
        {skills.map((s) => (
          <span
            key={s}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold"
            style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
          >
            {s}
            <button
              type="button"
              onClick={() => onChange(skills.filter((x) => x !== s))}
              aria-label={`Remove ${s}`}
            >
              ×
            </button>
          </span>
        ))}
        {skills.length === 0 && (
          <span className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
            No skills yet — draft from the JD or add your own.
          </span>
        )}
      </div>
      <div className="flex gap-2">
        <input
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add a skill and press Enter"
          aria-label={`Add ${label.toLowerCase()}`}
          className="flex-1 px-3 py-2 text-[13px] border rounded-md"
          style={{ borderColor: 'var(--border-strong)' }}
        />
        <button type="button" onClick={add} className="btn btn-ghost btn-sm shrink-0">
          Add
        </button>
      </div>
    </div>
  );
}
