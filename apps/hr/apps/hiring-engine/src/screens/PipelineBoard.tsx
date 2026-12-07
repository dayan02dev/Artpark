/**
 * PipelineBoard (3.C.1) — the HR pipeline, ported from the v8 PipelineBoard. v8 showed a single global
 * board across all roles with cards that "move automatically"; v1's board is PER ROLE (the contract's
 * `GET /roles/:id/pipeline`) with the 4 v1 stages and EXPLICIT moves. So this adds a role selector on
 * top of the v8 column layout: pick a role → see its board → move a card with the per-card control.
 *
 * Every card + count is what `GET /roles/:id/pipeline` returns (invariant #3 — the UI never recomputes
 * a stage). A move POSTs to `/applications/:id/pipeline`; on success the role's queries invalidate, so
 * the board AND the RoleDetail Applications tab both refresh from the server and always agree. The
 * server keeps status↔stage in sync and fires the candidate email on a real status transition.
 */
import { useState } from 'react';
import type {
  ApplicationWithCandidate,
  PipelineColumn,
  PipelineStage,
} from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { useRoles } from '../hooks/useRoles.js';
import { usePipelineBoard, useMovePipelineStage } from '../hooks/useApplications.js';
import { I_TrendUp } from '../ui/index.js';

interface PipelineBoardProps {
  onNav: (view: View) => void;
  onOpenCandidate: (application: ApplicationWithCandidate) => void;
}

/** The v1 board columns (order + accent), matching the v8 column styling for the v1 stages. */
const COLUMNS: readonly { key: PipelineStage; label: string; color: string }[] = [
  { key: 'applied', label: 'Applied', color: 'var(--text-soft)' },
  { key: 'shortlisted', label: 'Shortlisted', color: 'var(--art-green)' },
  { key: 'interviewing', label: 'Interview', color: 'var(--art-blue)' },
  { key: 'hired', label: 'Hired', color: 'var(--art-green)' },
  { key: 'rejected', label: 'Rejected', color: 'var(--art-coral)' },
];

/** The stages a card can be moved TO (the v1 set), for the per-card move control. */
const MOVE_TARGETS: readonly PipelineStage[] = [
  'applied',
  'shortlisted',
  'interviewing',
  'hired',
  'rejected',
];

export function PipelineBoard({ onNav, onOpenCandidate }: PipelineBoardProps) {
  const rolesQ = useRoles();
  const roles = rolesQ.data ?? [];
  const [roleId, setRoleId] = useState<string | null>(null);

  // Default to the first role once roles load (keeps the board populated on open).
  const activeRoleId = roleId ?? roles[0]?.id ?? null;
  const boardQ = usePipelineBoard(activeRoleId);
  const move = useMovePipelineStage(activeRoleId);

  const columnsByStage = new Map<PipelineStage, PipelineColumn>(
    (boardQ.data?.columns ?? []).map((c) => [c.stage, c]),
  );

  return (
    <Layout view="pipeline" onNav={onNav} title="Pipeline" breadcrumb="Dashboard / Pipeline">
      <div className="p-8">
        <div
          className="border rounded-lg p-3 mb-6 text-[12.5px] flex items-start gap-2 max-w-[900px]"
          style={{ background: 'var(--bg-tint)', borderColor: 'var(--border-strong)' }}
        >
          <I_TrendUp size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--art-blue)' }} />
          <div style={{ color: 'var(--text)' }}>
            Every applicant’s stage for a role in one view. Move a card to shortlist, hire, or
            reject — the candidate is emailed automatically, and the Applications tab stays in sync.
          </div>
        </div>

        {/* Role selector — the board is per role. */}
        <div className="flex items-center gap-3 mb-6">
          <label
            htmlFor="pipeline-role"
            className="text-[11px] font-bold tracking-[0.2em]"
            style={{ color: 'var(--text-muted)' }}
          >
            ROLE
          </label>
          <select
            id="pipeline-role"
            value={activeRoleId ?? ''}
            onChange={(e) => setRoleId(e.target.value)}
            className="py-2 px-3 rounded text-[13.5px] border min-w-[280px]"
            style={{ borderColor: 'var(--border-strong)', background: 'white' }}
            disabled={roles.length === 0}
          >
            {roles.length === 0 && <option value="">No roles yet</option>}
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </div>

        {rolesQ.isLoading ? (
          <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
            Loading roles…
          </div>
        ) : roles.length === 0 ? (
          <BoardPanel>Post a role to start moving applicants through the pipeline.</BoardPanel>
        ) : boardQ.isError ? (
          <BoardPanel>Couldn’t load the pipeline for this role. Try again.</BoardPanel>
        ) : boardQ.isLoading ? (
          <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
            Loading pipeline…
          </div>
        ) : (
          <div className="flex gap-4 overflow-x-auto pb-4">
            {COLUMNS.map((col) => {
              const column = columnsByStage.get(col.key);
              const items = column?.items ?? [];
              return (
                <div key={col.key} className="w-[240px] shrink-0">
                  <div className="flex items-center justify-between mb-2">
                    <span
                      className="text-[12px] font-bold tracking-wider"
                      style={{ color: col.color }}
                    >
                      {col.label.toUpperCase()}
                    </span>
                    <span
                      className="text-[11px] font-semibold px-1.5 rounded"
                      style={{ background: 'var(--bg-tint)', color: 'var(--text-soft)' }}
                    >
                      {items.length}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {items.map((app) => (
                      <PipelineCard
                        key={app.id}
                        app={app}
                        stage={col.key}
                        onOpen={() => onOpenCandidate(app)}
                        onMove={(toStage) => move.mutate({ applicationId: app.id, toStage })}
                        moving={move.isPending}
                      />
                    ))}
                    {items.length === 0 && (
                      <div
                        className="text-[11.5px] py-3 text-center rounded border border-dashed"
                        style={{ color: 'var(--text-soft)', borderColor: 'var(--border)' }}
                      >
                        —
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Layout>
  );
}

function PipelineCard({
  app,
  stage,
  onOpen,
  onMove,
  moving,
}: {
  app: ApplicationWithCandidate;
  stage: PipelineStage;
  onOpen: () => void;
  onMove: (toStage: PipelineStage) => void;
  moving: boolean;
}) {
  const name = app.candidate?.name ?? 'Candidate';
  // Per-role board → the role is the same for every card; show the candidate's tagline instead.
  const subline = app.candidate?.tagline ?? '';
  return (
    <div className="bg-white border rounded-lg p-3" style={{ borderColor: 'var(--border)' }}>
      <button
        type="button"
        onClick={onOpen}
        className="text-left w-full"
        aria-label={`Open ${name}`}
      >
        <div className="text-[13px] font-semibold leading-tight" style={{ color: 'var(--text)' }}>
          {name}
        </div>
        {subline && (
          <div className="text-[11.5px] mt-0.5 line-clamp-1" style={{ color: 'var(--text-soft)' }}>
            {subline}
          </div>
        )}
      </button>
      <div className="mt-2 flex items-center gap-1.5">
        <label className="sr-only" htmlFor={`move-${app.id}`}>
          Move {name} to stage
        </label>
        <select
          id={`move-${app.id}`}
          value={stage}
          onChange={(e) => {
            const next = e.target.value as PipelineStage;
            if (next !== stage) onMove(next);
          }}
          disabled={moving}
          className="text-[11.5px] py-1 px-1.5 rounded border w-full"
          style={{ borderColor: 'var(--border-strong)', background: 'white' }}
        >
          {MOVE_TARGETS.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

const STAGE_LABEL: Record<PipelineStage, string> = {
  applied: 'Applied',
  requested: 'Interview requested',
  interviewing: 'Interviewing',
  feedback_pending: 'Feedback pending',
  shortlisted: 'Shortlisted',
  salary: 'Salary',
  offer: 'Offer',
  hired: 'Hired',
  rejected: 'Rejected',
};

function BoardPanel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="bg-white border rounded-xl p-10 text-center text-[13px]"
      style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
    >
      {children}
    </div>
  );
}
