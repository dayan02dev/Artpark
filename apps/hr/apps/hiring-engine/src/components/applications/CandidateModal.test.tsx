/**
 * CandidateModal tests (2.C.2). Asserts the 9-dimension breakdown renders EXACTLY the earned/max +
 * reason strings the API returns (invariant #3 — never recomputed), and that Shortlist/Reject drive
 * the decision PATCH and close the modal on success.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { ApplicationWithCandidate } from '@artpark/shared-types';
import { CandidateModal } from './CandidateModal.js';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { server } from '../../mocks/server.js';
import { mockApplications } from '../../mocks/handlers.js';

const BASE = 'http://localhost:4000/api/v1';

function matchedApp(): ApplicationWithCandidate {
  const a = mockApplications().find((x) => x.id === 'app_hi');
  if (!a) throw new Error('fixture app_hi missing');
  return a;
}

function incompleteApp(): ApplicationWithCandidate {
  const a = mockApplications().find((x) => x.id === 'app_incomplete');
  if (!a) throw new Error('fixture app_incomplete missing');
  return a;
}

describe('CandidateModal', () => {
  it('renders all 9 breakdown dimensions with the API earned/max + reason strings verbatim', () => {
    const app = matchedApp();
    renderWithProviders(<CandidateModal application={app} onClose={vi.fn()} />);

    // The score header renders the API score, not a recomputed one (app_hi earned values sum to 96).
    expect(screen.getByText('96')).toBeInTheDocument();

    // All 9 dimension labels present.
    for (const label of [
      'Job Family match',
      'Sub-Family precise',
      'Open to ARTPARK track',
      'Work mode fit',
      'Experience level',
      'Salary fit',
      'Culture fit',
      'Notice period',
      'Location fit',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    // A specific earned/max pair + its reason string come straight from the API. (The top reason
    // also echoes the job_family sentence in the rationale banner, so allow >1 match there.)
    expect(screen.getByText('20/20')).toBeInTheDocument(); // job_family
    expect(screen.getAllByText('job_family scored 20/20.').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('culture scored 12/15.')).toBeInTheDocument();
  });

  it('renders the honest profile-incomplete panel instead of a fake breakdown', () => {
    renderWithProviders(<CandidateModal application={incompleteApp()} onClose={vi.fn()} />);
    expect(screen.getByText('Profile incomplete')).toBeInTheDocument();
    // No dimension bars for an incomplete profile.
    expect(screen.queryByText('Job Family match')).not.toBeInTheDocument();
    // The big MATCH SCORE header is hidden (no genuine score).
    expect(screen.queryByText('MATCH SCORE')).not.toBeInTheDocument();
  });

  it('shortlists via the decision PATCH and closes the modal on success', async () => {
    const onClose = vi.fn();
    let patched: { status?: string } = {};
    server.use(
      http.patch(`${BASE}/applications/:applicationId`, async ({ request }) => {
        patched = (await request.json()) as { status?: string };
        return HttpResponse.json({
          id: 'app_hi',
          roleId: 'r09',
          candidateId: 'c01',
          status: 'shortlisted',
          stage: 'shortlisted',
          fit: matchedApp().fit,
          scoringVersion: 'fit-v1',
          createdAt: '2026-07-14T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        });
      }),
    );

    renderWithProviders(<CandidateModal application={matchedApp()} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: /Shortlist/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patched.status).toBe('shortlisted');
  });

  it('rejects via the decision PATCH', async () => {
    let patched: { status?: string } = {};
    server.use(
      http.patch(`${BASE}/applications/:applicationId`, async ({ request }) => {
        patched = (await request.json()) as { status?: string };
        return HttpResponse.json({
          id: 'app_hi',
          roleId: 'r09',
          candidateId: 'c01',
          status: 'rejected',
          stage: 'rejected',
          fit: matchedApp().fit,
          scoringVersion: 'fit-v1',
          createdAt: '2026-07-14T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        });
      }),
    );
    renderWithProviders(<CandidateModal application={matchedApp()} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(patched.status).toBe('rejected'));
  });

  it('shows a decided banner (no action buttons) for a TERMINAL application (hired/rejected)', () => {
    const app = { ...matchedApp(), status: 'hired' as const };
    renderWithProviders(<CandidateModal application={app} onClose={vi.fn()} />);
    expect(screen.getByText(/Decision recorded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark hired/ })).not.toBeInTheDocument();
  });

  it('offers "Mark hired" for a SHORTLISTED application and PATCHes status hired (CS2.1)', async () => {
    let patched: { status?: string } = {};
    server.use(
      http.patch(`${BASE}/applications/:applicationId`, async ({ request }) => {
        patched = (await request.json()) as { status?: string };
        return HttpResponse.json({
          id: 'app_hi',
          roleId: 'r09',
          candidateId: 'c01',
          status: 'hired',
          stage: 'hired',
          fit: matchedApp().fit,
          scoringVersion: 'fit-v1',
          createdAt: '2026-07-14T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        });
      }),
    );
    const app = { ...matchedApp(), status: 'shortlisted' as const };
    renderWithProviders(<CandidateModal application={app} onClose={vi.fn()} />);
    // Shortlisted is NOT terminal — it offers Mark hired (+ Reject), not a decided banner.
    expect(screen.queryByText(/Decision recorded/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Mark hired/ }));
    await waitFor(() => expect(patched.status).toBe('hired'));
  });

  it('renders the AI summary block: template fallback shows WITHOUT an "AI-generated" label', async () => {
    renderWithProviders(<CandidateModal application={matchedApp()} onClose={vi.fn()} />);
    // The default MSW narrative handler returns source:'template' → the fallback "Why they fit:" style,
    // no AI label (the invisible fallback).
    expect(await screen.findByText(/Strong job-family and skills alignment/)).toBeInTheDocument();
    expect(screen.queryByText('AI-GENERATED SUMMARY')).not.toBeInTheDocument();
  });

  it('labels an LLM-sourced narrative as "AI-GENERATED SUMMARY"', async () => {
    server.use(
      http.post(`${BASE}/roles/:roleId/candidates/:candidateId/narrative`, () =>
        HttpResponse.json({
          narrative: 'Meera brings a proven perception stack and strong robotics fundamentals.',
          source: 'llm',
          model: 'google/gemini-2.0-flash-lite-001',
          cached: false,
        }),
      ),
    );
    renderWithProviders(<CandidateModal application={matchedApp()} onClose={vi.fn()} />);
    expect(await screen.findByText('AI-GENERATED SUMMARY')).toBeInTheDocument();
    expect(screen.getByText(/Meera brings a proven perception stack/)).toBeInTheDocument();
  });

  it('opens on a suggested match (2.C.2b): shows the breakdown but NO decision buttons', () => {
    const app = matchedApp();
    // A suggested match reuses the same candidate+fit but has no application to decide.
    renderWithProviders(
      <CandidateModal suggested={{ candidate: app.candidate!, fit: app.fit }} onClose={vi.fn()} />,
    );
    // Same breakdown renders (invariant #3).
    expect(screen.getByText('Job Family match')).toBeInTheDocument();
    expect(screen.getByText('96')).toBeInTheDocument();
    // But it's flagged not-applied and offers no Shortlist/Reject.
    expect(screen.getAllByText('Not yet applied').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Shortlist/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument();
    expect(screen.getByText(/haven’t applied to this role yet/)).toBeInTheDocument();
  });

  it('opens on a plain pool candidate (2.C.3): read-only profile, NO FIT/score/decision', () => {
    const app = matchedApp();
    const poolCandidate = app.candidate!; // a CandidateSummary — no role, no FIT in scope
    renderWithProviders(<CandidateModal poolCandidate={poolCandidate} onClose={vi.fn()} />);

    // The header renders (name), but there is NO score, NO FIT breakdown, NO tabs.
    expect(screen.getByText(poolCandidate.name!)).toBeInTheDocument();
    expect(screen.queryByText('MATCH SCORE')).not.toBeInTheDocument();
    expect(screen.queryByText('Job Family match')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /FIT breakdown/ })).not.toBeInTheDocument();

    // No decision buttons — there's no role to decide against.
    expect(screen.queryByRole('button', { name: /Shortlist/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Browsing the talent pool/)).toBeInTheDocument();

    // The read-only profile body shows the candidate's skills.
    if (poolCandidate.skills?.[0]) {
      expect(screen.getByText('SKILLS')).toBeInTheDocument();
      expect(screen.getByText(poolCandidate.skills[0])).toBeInTheDocument();
    }
  });
});
