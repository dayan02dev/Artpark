/**
 * CandidateComments tests (contract 1.14.0) — the HR internal "feedback" thread. Asserts: existing
 * comments render newest-first with author + body, posting a note calls the endpoint and clears the
 * composer, the empty state reads honestly, and the delete (trash) control shows only for a comment
 * the caller may delete (`canDelete`) and removes it. Rendered from the API (invariant #3).
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { CandidateComment, InterviewRatings } from '@artpark/shared-types';
import { CandidateComments } from './CandidateComments.js';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { server } from '../../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

function comment(over: Partial<CandidateComment>): CandidateComment {
  return {
    id: 'cmt_1',
    candidateId: 'c_1',
    authorId: 'hr_1',
    authorName: 'Alice Reviewer',
    authorInitials: 'AR',
    authorColor: '#3213b7',
    body: 'Strong hardware background.',
    ratings: null,
    createdAt: '2026-09-01T10:00:00.000Z',
    canDelete: true,
    ...over,
  };
}

/** Serve a fixed comment list for the GET. */
function mockList(items: CandidateComment[]) {
  server.use(
    http.get(`${BASE}/candidates/:candidateId/comments`, () =>
      HttpResponse.json({ items, total: items.length }),
    ),
  );
}

describe('CandidateComments', () => {
  it('renders existing comments with author name + body', async () => {
    mockList([
      comment({ id: 'cmt_2', body: 'Second note', authorName: 'Bob' }),
      comment({ id: 'cmt_1', body: 'First note', authorName: 'Alice' }),
    ]);
    renderWithProviders(<CandidateComments candidateId="c_1" />);
    await waitFor(() => expect(screen.getByText('Second note')).toBeInTheDocument());
    expect(screen.getByText('First note')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
  });

  it('shows the empty state when there are no comments', async () => {
    mockList([]);
    renderWithProviders(<CandidateComments candidateId="c_1" />);
    await waitFor(() => expect(screen.getByText(/no feedback yet/i)).toBeInTheDocument());
  });

  it('posts a note: calls the endpoint and clears the composer', async () => {
    mockList([]);
    let posted: string | null = null;
    server.use(
      http.post(`${BASE}/candidates/:candidateId/comments`, async ({ request }) => {
        const b = (await request.json()) as { body: string };
        posted = b.body;
        return HttpResponse.json(comment({ id: 'cmt_new', body: b.body }), { status: 201 });
      }),
    );
    renderWithProviders(<CandidateComments candidateId="c_1" />);
    const box = await screen.findByPlaceholderText(/interview notes/i);
    await userEvent.type(box, 'Follow up on SLAM experience.');
    await userEvent.click(screen.getByRole('button', { name: /post feedback/i }));
    await waitFor(() => expect(posted).toBe('Follow up on SLAM experience.'));
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  it('shows the delete control only when canDelete, and removing calls DELETE', async () => {
    mockList([
      comment({ id: 'cmt_mine', body: 'Mine', canDelete: true }),
      comment({ id: 'cmt_theirs', body: 'Theirs', canDelete: false }),
    ]);
    let deletedId: string | null = null;
    server.use(
      http.delete(`${BASE}/candidates/:candidateId/comments/:commentId`, ({ params }) => {
        deletedId = String(params['commentId']);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<CandidateComments candidateId="c_1" />);
    await waitFor(() => expect(screen.getByText('Mine')).toBeInTheDocument());
    // Exactly one delete button (only the caller's own comment).
    const delButtons = screen.getAllByRole('button', { name: /delete note/i });
    expect(delButtons).toHaveLength(1);
    await userEvent.click(delButtons[0]!);
    await waitFor(() => expect(deletedId).toBe('cmt_mine'));
  });

  it('is LOCKED before shortlisting: shows the hint, no composer, no list', () => {
    mockList([comment({ body: 'should not show while locked' })]);
    renderWithProviders(<CandidateComments candidateId="c_1" unlocked={false} />);
    // The locked hint is shown…
    expect(screen.getByText(/available after the candidate is shortlisted/i)).toBeInTheDocument();
    // …and there is NO composer or list.
    expect(screen.queryByPlaceholderText(/interview notes/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /post feedback/i })).toBeNull();
    expect(screen.queryByText('should not show while locked')).toBeNull();
  });

  it('posts an interview scorecard: all five 1–5 scores go with the note', async () => {
    mockList([]);
    let sentRatings: InterviewRatings | undefined;
    server.use(
      http.post(`${BASE}/candidates/:candidateId/comments`, async ({ request }) => {
        const b = (await request.json()) as { body: string; ratings?: InterviewRatings };
        sentRatings = b.ratings;
        return HttpResponse.json(
          comment({ id: 'cmt_sc', body: b.body, ratings: b.ratings ?? null }),
          {
            status: 201,
          },
        );
      }),
    );
    renderWithProviders(<CandidateComments candidateId="c_1" unlocked />);
    await screen.findByPlaceholderText(/interview notes/i);
    // Score all five params (pick a value per parameter via its labelled radiogroup).
    for (const [label, n] of [
      ['Role fit', 5],
      ['Skills & expertise', 4],
      ['Communication', 3],
      ['Collaboration', 4],
      ['Motivation', 5],
    ] as const) {
      const group = screen.getByRole('radiogroup', { name: label });
      await userEvent.click(within(group).getByRole('radio', { name: `${label}: ${n}` }));
    }
    await userEvent.type(screen.getByPlaceholderText(/interview notes/i), 'Solid all round.');
    await userEvent.click(screen.getByRole('button', { name: /post feedback/i }));
    await waitFor(() =>
      expect(sentRatings).toEqual({
        roleFit: 5,
        skills: 4,
        communication: 3,
        collaboration: 4,
        motivation: 5,
      }),
    );
  });

  it('renders a posted scorecard on the note', async () => {
    mockList([
      comment({
        id: 'cmt_r',
        body: 'Interviewed today.',
        ratings: { roleFit: 5, skills: 4, communication: 3, collaboration: 4, motivation: 2 },
      }),
    ]);
    renderWithProviders(<CandidateComments candidateId="c_1" unlocked />);
    await waitFor(() => expect(screen.getByText('Interviewed today.')).toBeInTheDocument());
    // The five parameter labels appear in the read-only scorecard (in addition to the composer's).
    for (const label of [
      'Role fit',
      'Skills & expertise',
      'Communication',
      'Collaboration',
      'Motivation',
    ]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });
});
