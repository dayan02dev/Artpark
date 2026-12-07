/**
 * SignalsPanel tests (A4). Asserts the panel renders the API signals grouped by kind with their
 * evidence quotes, that HR can dismiss a signal (client-only, never persisted), that the panel is
 * clearly framed as NOT part of the score, that the empty/unavailable state reads honestly, and that
 * the paste-LinkedIn box runs the on-demand analysis (labelled HR-supplied). The panel renders EXACTLY
 * what the API returns (invariant #3) — it never computes a signal itself.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { CandidateSignals } from '@artpark/shared-types';
import { SignalsPanel } from './SignalsPanel.js';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { server } from '../../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

const SIGNALS: CandidateSignals = {
  source: 'llm',
  usedLinkedinText: false,
  signals: [
    {
      kind: 'ownership',
      observation: 'Founded a people function from scratch — worth exploring what they built.',
      evidence: 'Set up the entire HR function at a seed-stage startup.',
      sourceLabel: 'Essay',
    },
    {
      kind: 'tenure',
      observation: '4 roles in 5 years — worth asking about the motivation for the moves.',
      evidence: '4 roles in 5 years',
      sourceLabel: 'Work history',
    },
  ],
};

/** Serve a signals result for the auto-load POST. */
function mockSignals(result: CandidateSignals = SIGNALS) {
  server.use(
    http.post(`${BASE}/candidates/:candidateId/signals`, async ({ request }) => {
      const body = (await request.json().catch(() => ({}))) as { linkedinText?: string };
      // A LinkedIn run gets a distinct signal so the test can tell the two apart.
      if (body?.linkedinText) {
        return HttpResponse.json({
          source: 'llm',
          usedLinkedinText: true,
          signals: [
            {
              kind: 'coachability',
              observation: 'Mentors juniors — worth exploring their leadership style.',
              evidence: 'I mentor junior recruiters and share playbooks.',
              sourceLabel: 'HR-supplied LinkedIn text',
            },
          ],
        } satisfies CandidateSignals);
      }
      return HttpResponse.json(result);
    }),
  );
}

describe('SignalsPanel', () => {
  it('renders the API signals grouped by kind with their evidence quotes, framed as NOT the score', async () => {
    mockSignals();
    renderWithProviders(<SignalsPanel candidateId="c_sig" />);

    // The panel is explicitly framed as insights, not scoring.
    expect(await screen.findByText(/worth exploring in interview/i)).toBeInTheDocument();
    expect(screen.getByText(/not part of the FIT score/i)).toBeInTheDocument();

    // Both signals render with their observation + the cited evidence quote + source.
    expect(await screen.findByText(/Founded a people function from scratch/)).toBeInTheDocument();
    expect(screen.getByText(/Set up the entire HR function/)).toBeInTheDocument();
    expect(screen.getByText(/4 roles in 5 years — worth asking/)).toBeInTheDocument();
    // Grouped by kind — the kind labels show.
    expect(screen.getByText('Ownership & initiative')).toBeInTheDocument();
    expect(screen.getByText('Tenure pattern')).toBeInTheDocument();
  });

  it('lets HR DISMISS a signal (client-only) — it disappears and the other remains', async () => {
    mockSignals();
    const user = userEvent.setup();
    renderWithProviders(<SignalsPanel candidateId="c_sig" />);
    await screen.findByText(/Founded a people function from scratch/);

    const dismissButtons = screen.getAllByLabelText('Dismiss this signal');
    await user.click(dismissButtons[0]!); // dismiss the ownership signal

    await waitFor(() =>
      expect(screen.queryByText(/Founded a people function from scratch/)).not.toBeInTheDocument(),
    );
    // The other signal is untouched.
    expect(screen.getByText(/4 roles in 5 years — worth asking/)).toBeInTheDocument();
  });

  it('shows an honest empty state when the analysis is unavailable (no fake signals)', async () => {
    mockSignals({ source: 'unavailable', usedLinkedinText: false, signals: [] });
    renderWithProviders(<SignalsPanel candidateId="c_sig" />);
    expect(await screen.findByText(/analysis is unavailable/i)).toBeInTheDocument();
  });

  it('paste-LinkedIn box runs the on-demand analysis and shows the HR-supplied result', async () => {
    mockSignals();
    const user = userEvent.setup();
    renderWithProviders(<SignalsPanel candidateId="c_sig" />);
    await screen.findByText(/Founded a people function from scratch/);

    await user.click(screen.getByRole('button', { name: /Paste LinkedIn content to analyse/i }));
    await user.type(
      screen.getByLabelText(/Paste LinkedIn content/i),
      'I mentor junior recruiters.',
    );
    await user.click(screen.getByRole('button', { name: /Analyse content/i }));

    // The HR-supplied result supersedes the auto-loaded signals.
    expect(await screen.findByText(/Mentors juniors/)).toBeInTheDocument();
    expect(
      screen.getByText(/Showing signals from HR-supplied LinkedIn content/i),
    ).toBeInTheDocument();
  });
});
