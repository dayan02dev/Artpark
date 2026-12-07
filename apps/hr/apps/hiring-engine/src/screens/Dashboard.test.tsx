import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Dashboard } from './Dashboard.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

describe('Dashboard', () => {
  // Assert a stat card by pairing its label with its value. The label text can also appear as a
  // drilldown column header, and the value can appear in the sidebar badge — so scope to the stat
  // card <button> whose label text matches.
  const cardValue = (label: string): string | null | undefined => {
    const card = screen
      .getAllByText(label)
      .map((el) => el.closest('button'))
      .find((btn): btn is HTMLButtonElement => btn !== null);
    return card?.querySelector('.font-display')?.textContent;
  };

  it('renders real counts from the stats endpoint', async () => {
    renderWithProviders(<Dashboard onNav={vi.fn()} />);

    // Seed: 12 live roles, applications = sum(applicationsCount)=138, matched = sum(matchesCount)=71.
    await waitFor(() => expect(cardValue('Total Jobs Posted')).toBe('12'));
    expect(cardValue('Total Applications')).toBe('138');
    expect(cardValue('Matched Applications')).toBe('71');
    expect(cardValue('Time to Hire (TTH)')).toBe('32d');

    expect(screen.getByText('≥70 score')).toBeInTheDocument();
  });

  it('does not render interview-dependent tiles (v1 scope)', async () => {
    renderWithProviders(<Dashboard onNav={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Total Jobs Posted')).toBeInTheDocument());

    expect(screen.queryByText('Ongoing Interviews')).not.toBeInTheDocument();
    expect(screen.queryByText('Interviews & Feedback')).not.toBeInTheDocument();
  });

  it('shows an error state when the stats endpoint fails', async () => {
    server.use(
      http.get('http://localhost:4000/api/v1/dashboard/stats', () =>
        HttpResponse.json({ error: { code: 'BOOM', message: 'nope' } }, { status: 500 }),
      ),
    );
    renderWithProviders(<Dashboard onNav={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByText('Couldn’t load your dashboard.')).toBeInTheDocument(),
    );
  });
});
