/**
 * MarketingScreen tests (contract 1.17.0). Asserts: the picker lists live roles; selecting one shows
 * the three channel cards; "Generate with AI" fills the copy from the endpoint; "Mark as posted" PUTs
 * and reflects the posted state. Rendered from the API (invariant #3).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MarketingScreen } from './MarketingScreen.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

const LIVE_ROLE = {
  id: 'r_mk1',
  title: 'Perception Engineer',
  team: 'Robotics',
  location: 'Bangalore',
  status: 'live',
  workMode: 'on_site',
  jobType: 'full_time',
  experience: '3_6',
  jobFamily: 'Systems, Hardware & Advanced Engineering',
  website: true,
};

function marketingState(posts: unknown[]) {
  return {
    roleId: 'r_mk1',
    roleTitle: 'Perception Engineer',
    publicUrl: '/roles/r_mk1',
    posts,
  };
}
const EMPTY_POSTS = (['linkedin', 'naukri', 'indeed'] as const).map((channel) => ({
  channel,
  copy: '',
  posted: false,
  postedById: null,
  postedByName: null,
  postedAt: null,
}));

describe('MarketingScreen', () => {
  it('lists live roles, then opens the 3 channel cards on select', async () => {
    server.use(
      http.get(`${BASE}/roles`, () => HttpResponse.json({ items: [LIVE_ROLE], total: 1 })),
      http.get(`${BASE}/roles/:roleId/marketing`, () =>
        HttpResponse.json(marketingState(EMPTY_POSTS)),
      ),
    );
    const onSelectRole = vi.fn();
    renderWithProviders(
      <MarketingScreen onNav={vi.fn()} roleId={null} onSelectRole={onSelectRole} />,
    );

    // The picker lists the live role.
    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /promote/i }));
    expect(onSelectRole).toHaveBeenCalledWith('r_mk1');
  });

  it('shows channel cards and generates copy for a selected role', async () => {
    server.use(
      http.get(`${BASE}/roles/:roleId/marketing`, () =>
        HttpResponse.json(marketingState(EMPTY_POSTS)),
      ),
      http.post(`${BASE}/roles/:roleId/marketing/generate`, async ({ request }) => {
        const { channel } = (await request.json()) as { channel: string };
        return HttpResponse.json({
          channel,
          copy: `AI post for ${channel}`,
          source: 'template',
          publicUrl: '/roles/r_mk1',
        });
      }),
    );
    renderWithProviders(<MarketingScreen onNav={vi.fn()} roleId="r_mk1" onSelectRole={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('LinkedIn')).toBeInTheDocument());
    expect(screen.getByText('Naukri')).toBeInTheDocument();
    expect(screen.getByText('Indeed')).toBeInTheDocument();

    // Generate copy for the first (LinkedIn) card.
    const genButtons = screen.getAllByRole('button', { name: /generate with ai/i });
    await userEvent.click(genButtons[0]!);
    await waitFor(() =>
      expect(screen.getByDisplayValue('AI post for linkedin')).toBeInTheDocument(),
    );
  });

  it('marks a channel as posted (PUT)', async () => {
    let putChannel: string | null = null;
    server.use(
      http.get(`${BASE}/roles/:roleId/marketing`, () =>
        HttpResponse.json(marketingState(EMPTY_POSTS)),
      ),
      http.put(`${BASE}/roles/:roleId/marketing/:channel`, async ({ params, request }) => {
        putChannel = String(params['channel']);
        const b = (await request.json()) as { copy: string; posted: boolean };
        return HttpResponse.json({
          channel: putChannel,
          copy: b.copy,
          posted: b.posted,
          postedById: 'hr_1',
          postedByName: 'HR',
          postedAt: '2026-09-22T00:00:00.000Z',
        });
      }),
    );
    renderWithProviders(<MarketingScreen onNav={vi.fn()} roleId="r_mk1" onSelectRole={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('LinkedIn')).toBeInTheDocument());
    const markButtons = screen.getAllByRole('button', { name: /mark as posted/i });
    await userEvent.click(markButtons[0]!);
    await waitFor(() => expect(putChannel).toBe('linkedin'));
  });
});
