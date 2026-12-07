/**
 * PipelineBoard tests (3.C.1). Exercises the v8-ported board against the MSW test server: the role
 * selector drives which role's board loads, columns + counts render from `GET /roles/:id/pipeline`
 * (invariant #3 — the UI never recomputes a stage), and moving a card POSTs to the move endpoint and
 * refetches so the board reflects the server's new state. Board↔server agreement is the whole point.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { PipelineBoard as PipelineBoardData } from '@artpark/shared-types';
import { PipelineBoard } from './PipelineBoard.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

const ROLES = [
  {
    id: 'r09',
    title: 'Perception Engineer',
    status: 'live',
    workMode: 'on_site',
    experience: '3_6',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
  },
];

function boardWith(applied: string[], shortlisted: string[] = []): PipelineBoardData {
  const card = (id: string, name: string) =>
    ({
      id,
      roleId: 'r09',
      candidateId: `c_${id}`,
      status: 'new',
      stage: 'applied',
      fit: { score: 80, matched: true, version: 'fit-v1', breakdown: [] },
      scoringVersion: 'fit-v1',
      createdAt: '2026-07-01T00:00:00.000Z',
      candidate: { id: `c_${id}`, status: 'live', name, tagline: `${name} tagline` },
    }) as never;
  return {
    roleId: 'r09',
    columns: [
      { stage: 'applied', count: applied.length, items: applied.map((n, i) => card(`a${i}`, n)) },
      {
        stage: 'shortlisted',
        count: shortlisted.length,
        items: shortlisted.map((n, i) => card(`s${i}`, n)),
      },
      { stage: 'hired', count: 0, items: [] },
      { stage: 'rejected', count: 0, items: [] },
    ],
  };
}

/** Roles list (selector + Layout) + a pipeline board handler. */
function baseHandlers(board: PipelineBoardData) {
  return [
    http.get(`${BASE}/roles`, () => HttpResponse.json({ items: ROLES, total: ROLES.length })),
    http.get(`${BASE}/roles/:roleId/pipeline`, () => HttpResponse.json(board)),
  ];
}

describe('PipelineBoard', () => {
  it('renders the v1 stage columns with counts + cards for the selected role', async () => {
    server.use(...baseHandlers(boardWith(['Priya Sharma', 'Rohan Banerjee'])));
    renderWithProviders(<PipelineBoard onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    expect(screen.getByText('Rohan Banerjee')).toBeInTheDocument();
    // All five v1 columns present (headers) — Interview added in 1.16.0.
    for (const label of ['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'HIRED', 'REJECTED']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('opens a candidate on click', async () => {
    server.use(...baseHandlers(boardWith(['Priya Sharma'])));
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<PipelineBoard onNav={vi.fn()} onOpenCandidate={onOpen} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /Open Priya Sharma/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ candidateId: 'c_a0' }));
  });

  it('moving a card POSTs to the move endpoint and refetches the board (board↔server agree)', async () => {
    let moved: { applicationId?: string; toStage?: string } = {};
    // First board load: one applied. After the move: that card is in shortlisted.
    let boardState = boardWith(['Priya Sharma']);
    server.use(
      http.get(`${BASE}/roles`, () => HttpResponse.json({ items: ROLES, total: ROLES.length })),
      http.get(`${BASE}/roles/:roleId/pipeline`, () => HttpResponse.json(boardState)),
      http.post(`${BASE}/applications/:applicationId/pipeline`, async ({ params, request }) => {
        const bodyJson = (await request.json()) as { toStage: string };
        moved = { applicationId: params['applicationId'] as string, toStage: bodyJson.toStage };
        boardState = boardWith([], ['Priya Sharma']); // server now reports her in shortlisted
        return HttpResponse.json({
          id: 'a0',
          roleId: 'r09',
          candidateId: 'c_a0',
          status: 'shortlisted',
          stage: 'shortlisted',
          fit: { score: 80, matched: true, version: 'fit-v1', breakdown: [] },
          scoringVersion: 'fit-v1',
          createdAt: '2026-07-01T00:00:00.000Z',
        });
      }),
    );

    const user = userEvent.setup();
    renderWithProviders(<PipelineBoard onNav={vi.fn()} onOpenCandidate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());

    // Move her via the per-card control.
    await user.selectOptions(screen.getByLabelText(/Move Priya Sharma to stage/), 'shortlisted');

    await waitFor(() => expect(moved.toStage).toBe('shortlisted'));
    expect(moved.applicationId).toBe('a0');

    // After refetch, the shortlisted column shows count 1 and applied is empty.
    await waitFor(() => {
      const shortlistedCol = screen.getByText('SHORTLISTED').closest('div')!.parentElement!;
      expect(within(shortlistedCol).getByText('Priya Sharma')).toBeInTheDocument();
    });
  });

  it('shows an empty state when there are no roles', async () => {
    server.use(http.get(`${BASE}/roles`, () => HttpResponse.json({ items: [], total: 0 })));
    renderWithProviders(<PipelineBoard onNav={vi.fn()} onOpenCandidate={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByText(/Post a role to start moving applicants/)).toBeInTheDocument(),
    );
  });
});
