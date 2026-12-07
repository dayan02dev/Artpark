/**
 * CandidatePool tests (2.C.3). Exercises the v8-ported HR pool screen against the MSW test server:
 * the candidate grid + family rail render from `GET /candidates`, the search box + status filter
 * drive the query (the SERVER filters — the UI renders what it returns, invariant #3/#6), the family
 * rail counts come from the unfiltered fetch, and clicking a card opens the candidate (read-only).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { CandidateSummary } from '@artpark/shared-types';
import { CandidatePool } from './CandidatePool.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

const POOL: CandidateSummary[] = [
  {
    id: 'c01',
    status: 'live',
    name: 'Priya Sharma',
    initials: 'PS',
    tagline: 'Robotics engineer who ships hardware',
    location: 'Bangalore',
    experience: '4-6',
    searchStatus: 'active',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    skills: ['ROS2', 'C++', 'SLAM'],
  },
  {
    id: 'c02',
    status: 'live',
    name: 'Arjun Iyer',
    initials: 'AI',
    tagline: 'Computer vision researcher',
    location: 'Bangalore',
    experience: '2-3',
    searchStatus: 'exploring',
    jobFamilies: ['Software, AI & Computational Engineering'],
    skills: ['PyTorch', 'Vision'],
  },
];

/** A stand-in for the real server: applies q / jobFamily / searchStatus like the pool service. */
function poolHandler() {
  return http.get(`${BASE}/candidates`, ({ request }) => {
    const url = new URL(request.url);
    const q = url.searchParams.get('q')?.toLowerCase();
    const family = url.searchParams.get('jobFamily');
    const status = url.searchParams.get('searchStatus');
    let items = POOL;
    if (family) items = items.filter((c) => c.jobFamilies?.includes(family as never));
    if (status) items = items.filter((c) => c.searchStatus === status);
    if (q) {
      items = items.filter((c) =>
        [c.name ?? '', c.tagline ?? '', ...(c.skills ?? [])].some((h) =>
          h.toLowerCase().includes(q),
        ),
      );
    }
    return HttpResponse.json({ items, total: items.length });
  });
}

describe('CandidatePool', () => {
  it('renders the candidate grid + family rail from the API', async () => {
    server.use(poolHandler());
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    expect(screen.getByText('Arjun Iyer')).toBeInTheDocument();
    // The rail shows a per-family count from the unfiltered fetch.
    expect(
      screen.getByRole('button', { name: /Systems, Hardware & Advanced Engineering/ }),
    ).toBeInTheDocument();
    // Skill chips render (capped at 4).
    expect(screen.getByText('ROS2')).toBeInTheDocument();
  });

  it('filters by free-text search (the query drives the API)', async () => {
    server.use(poolHandler());
    const user = userEvent.setup();
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await user.type(screen.getByLabelText('Search candidates'), 'pytorch');

    await waitFor(() => expect(screen.queryByText('Priya Sharma')).not.toBeInTheDocument());
    expect(screen.getByText('Arjun Iyer')).toBeInTheDocument();
  });

  it('filters by search status', async () => {
    server.use(poolHandler());
    const user = userEvent.setup();
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Arjun Iyer')).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Filter by search status'), 'exploring');

    await waitFor(() => expect(screen.queryByText('Priya Sharma')).not.toBeInTheDocument());
    expect(screen.getByText('Arjun Iyer')).toBeInTheDocument();
  });

  it('filters by job family from the rail', async () => {
    server.use(poolHandler());
    const user = userEvent.setup();
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await user.click(
      screen.getByRole('button', { name: /Software, AI & Computational Engineering/ }),
    );

    await waitFor(() => expect(screen.queryByText('Priya Sharma')).not.toBeInTheDocument());
    expect(screen.getByText('Arjun Iyer')).toBeInTheDocument();
  });

  it('opens a candidate on click (read-only pool view)', async () => {
    server.use(poolHandler());
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={onOpen} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await user.click(screen.getByText('Priya Sharma'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'c01' }));
  });

  it('shows an empty state when no candidate matches', async () => {
    server.use(
      http.get(`${BASE}/candidates`, ({ request }) => {
        const url = new URL(request.url);
        // The unfiltered "all" fetch still returns the pool; the filtered one is empty.
        if (url.searchParams.get('q')) return HttpResponse.json({ items: [], total: 0 });
        return HttpResponse.json({ items: POOL, total: POOL.length });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await user.type(screen.getByLabelText('Search candidates'), 'zzz_nothing');
    await waitFor(() => expect(screen.getByText(/No candidates match/)).toBeInTheDocument());
  });

  it('renders an error state when the pool fetch fails', async () => {
    server.use(
      http.get(`${BASE}/candidates`, () =>
        HttpResponse.json({ error: { code: 'INTERNAL', message: 'boom' } }, { status: 500 }),
      ),
    );
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByText(/Couldn’t load the candidate pool/)).toBeInTheDocument(),
    );
  });
});

// A focused check that the header banner count comes from the unfiltered total.
describe('CandidatePool intro banner', () => {
  it('reports the total number of live profiles', async () => {
    server.use(poolHandler());
    renderWithProviders(<CandidatePool onNav={vi.fn()} onOpenCandidate={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    const banner = screen.getByText(/Search the talent pool/).closest('div')!;
    expect(within(banner).getByText(/2 live profiles/)).toBeInTheDocument();
  });
});
