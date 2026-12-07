/**
 * ApplicationCard — the 3-action inline panel (product decision, 2026-08). The right side is three
 * actions (View scores / Review résumé / View full profile); each expands INLINE. The card no longer
 * opens a modal. Asserts: the actions render; the Matched chip shows for a scored+matched application
 * (and NEVER for provisional/failed); clicking "View scores" reveals the FIT breakdown verbatim
 * (invariant #3); a provisional score shows the deterministic /55, never /100 or a Matched chip.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApplicationWithCandidate, FitBreakdown, ScoringStatus } from '@artpark/shared-types';
import { ApplicationCard } from './ApplicationCard.js';

function fit(score: number, matched: boolean): FitBreakdown {
  return {
    score,
    matched,
    version: 'fit-v3',
    breakdown: [
      { dimension: 'skills', earned: 18, max: 20, reason: 'Strong skills overlap.' },
      { dimension: 'work_relevance', earned: 0, max: 20, reason: 'AI pending.' },
    ],
    topReasons: ['Strong skills overlap.'],
  };
}

function app(over: {
  scoringStatus: ScoringStatus;
  score: number;
  matched: boolean;
}): ApplicationWithCandidate {
  return {
    id: 'a1',
    roleId: 'r09',
    candidateId: 'c1',
    status: 'new',
    scoringStatus: over.scoringStatus,
    stage: 'applied',
    fit: fit(over.score, over.matched),
    scoringVersion: 'fit-v3',
    createdAt: '2026-07-20T00:00:00.000Z',
    updatedAt: '2026-07-20T00:00:00.000Z',
    candidate: {
      id: 'c1',
      status: 'live',
      name: 'Asha Rao',
      initials: 'AR',
      location: 'Bangalore',
      experience: '4-6',
      notice: 'immediate',
      searchStatus: 'active',
      skills: [],
    },
  };
}

describe('ApplicationCard — 3-action inline panel', () => {
  it('renders the three action buttons', () => {
    render(
      <ApplicationCard
        application={app({ scoringStatus: 'complete', score: 82, matched: true })}
      />,
    );
    expect(screen.getByRole('button', { name: /view scores/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /review résumé/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /view full profile/i })).toBeInTheDocument();
  });

  it('scored+matched: shows the Matched chip; scores hidden until "View scores" is clicked', async () => {
    const user = userEvent.setup();
    render(
      <ApplicationCard
        application={app({ scoringStatus: 'complete', score: 82, matched: true })}
      />,
    );
    expect(screen.getByText('Matched')).toBeInTheDocument();
    // Score is behind the action, not shown up front.
    expect(screen.queryByText('/100')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /view scores/i }));
    expect(screen.getByText('/100')).toBeInTheDocument();
    expect(screen.getByText('WHY THEY FIT')).toBeInTheDocument();
  });

  it('provisional: no Matched chip; expanded scores show the deterministic /55, never /100', async () => {
    const user = userEvent.setup();
    render(
      <ApplicationCard
        application={app({ scoringStatus: 'provisional', score: 55, matched: true })}
      />,
    );
    expect(screen.queryByText('Matched')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /view scores/i }));
    expect(screen.getByText('/55')).toBeInTheDocument();
    expect(screen.queryByText('/100')).not.toBeInTheDocument();
  });

  it('failed: no Matched chip', () => {
    render(
      <ApplicationCard application={app({ scoringStatus: 'failed', score: 48, matched: false })} />,
    );
    expect(screen.queryByText('Matched')).not.toBeInTheDocument();
  });
});
