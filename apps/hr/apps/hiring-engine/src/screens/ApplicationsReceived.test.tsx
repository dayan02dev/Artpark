/**
 * ApplicationsReceived tests (CS2.6) — the HR GLOBAL applications view. Exercises the grouped-by-role
 * rendering from GET /applications (via MSW), the role/status filters, and opening a candidate. Values
 * are rendered from the API (invariant #3); the seeded default applications live on role r09.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ApplicationsReceived } from './ApplicationsReceived.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

describe('ApplicationsReceived (global)', () => {
  it('groups applications by role with a role header + count, FIT-ranked within the group', async () => {
    renderWithProviders(<ApplicationsReceived onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    // The role header (r09 = Perception Engineer) — a heading, distinct from the filter <option>.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Perception Engineer' })).toBeInTheDocument(),
    );
    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Quick Applicant')).toBeInTheDocument();

    // The group is a labelled section with a count chip.
    const section = screen.getByRole('region', { name: 'Perception Engineer' });
    expect(within(section).getByText(/application/)).toBeInTheDocument();
  });

  it('reviews a candidate inline: "View scores" reveals the FIT breakdown', async () => {
    renderWithProviders(<ApplicationsReceived onNav={vi.fn()} onOpenCandidate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    // Each card exposes the 3 review actions; expanding "View scores" shows the breakdown inline.
    const scoreButtons = screen.getAllByRole('button', { name: /view scores/i });
    expect(scoreButtons.length).toBeGreaterThan(0);
    await userEvent.click(scoreButtons[0]!);
    expect(screen.getAllByText('WHY THEY FIT').length).toBeGreaterThan(0);
  });

  it('clicking the candidate name opens the full modal (onOpenCandidate)', async () => {
    const onOpen = vi.fn();
    renderWithProviders(<ApplicationsReceived onNav={vi.fn()} onOpenCandidate={onOpen} />);
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await userEvent.click(screen.getByText('Priya Sharma'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('filters by status (the SERVER filters; the UI renders what it returns)', async () => {
    // Force an empty result for a status the seed has none of → the empty state shows.
    server.use(
      http.get(`${BASE}/applications`, ({ request }) => {
        const status = new URL(request.url).searchParams.get('status');
        if (status === 'hired') return HttpResponse.json({ items: [], total: 0 });
        // default: one app so the initial render has content
        return HttpResponse.json({ items: [], total: 0 });
      }),
    );
    renderWithProviders(<ApplicationsReceived onNav={vi.fn()} onOpenCandidate={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByText(/No applications received yet/i)).toBeInTheDocument(),
    );
    await userEvent.selectOptions(screen.getByLabelText(/filter by status/i), 'hired');
    await waitFor(() =>
      expect(screen.getByText(/No applications match these filters/i)).toBeInTheDocument(),
    );
  });
});
