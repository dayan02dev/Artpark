/**
 * SettingsPage tests (3.C.2). Exercises the read-only FIT config view against the MSW test server:
 * the account section shows the signed-in HR user, and the FIT config table renders the version,
 * matched threshold, every dimension with its max, and the 100-point total — all from `GET /fit/config`
 * (the UI never edits or recomputes; it's a transparency surface, invariant #3).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { SettingsPage } from './SettingsPage.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

const FIT_CONFIG = {
  version: 'fit-v1',
  matchedThreshold: 70,
  dimensions: [
    { dimension: 'job_family', max: 20, notes: 'Primary signal.' },
    { dimension: 'sub_family', max: 10 },
    { dimension: 'track', max: 10 },
    { dimension: 'work_mode', max: 10 },
    { dimension: 'experience', max: 10 },
    { dimension: 'salary', max: 15 },
    { dimension: 'culture', max: 15 },
    { dimension: 'notice', max: 5 },
    { dimension: 'location', max: 5 },
  ],
};

describe('SettingsPage', () => {
  it('renders the account section and the read-only FIT config table', async () => {
    server.use(http.get(`${BASE}/fit/config`, () => HttpResponse.json(FIT_CONFIG)));
    renderWithProviders(<SettingsPage onNav={vi.fn()} />);

    // Account section (HR user). The name also appears in the sidebar footer, so allow >1.
    expect(screen.getByText('Your account')).toBeInTheDocument();
    expect(screen.getAllByText(/Sumangal Paul/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('ARTPARK @ IISc')).toBeInTheDocument();

    // FIT config loads: version + threshold + all 9 dimensions + the 100 total.
    await waitFor(() => expect(screen.getByText('fit-v1')).toBeInTheDocument());
    expect(screen.getByText('70/100')).toBeInTheDocument();
    expect(screen.getByText('Job Family match')).toBeInTheDocument();
    expect(screen.getByText('Salary fit')).toBeInTheDocument();
    // The 100-point total row.
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
  });

  it('saves the interview scheduling (Calendly) link', async () => {
    server.use(http.get(`${BASE}/fit/config`, () => HttpResponse.json(FIT_CONFIG)));
    let putBody: { schedulingUrl?: string } | null = null;
    server.use(
      http.get(`${BASE}/settings/interview`, () =>
        HttpResponse.json({ schedulingUrl: '', message: '' }),
      ),
      http.put(`${BASE}/settings/interview`, async ({ request }) => {
        putBody = (await request.json()) as { schedulingUrl?: string };
        return HttpResponse.json(putBody);
      }),
    );
    renderWithProviders(<SettingsPage onNav={vi.fn()} />);

    const url = await screen.findByLabelText(/scheduling link/i);
    await userEvent.type(url, 'https://calendly.com/sanjayhc789/30min');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() =>
      expect(putBody?.schedulingUrl).toBe('https://calendly.com/sanjayhc789/30min'),
    );
    expect(await screen.findByText(/saved\./i)).toBeInTheDocument();
  });

  it('shows an error state when the config fails to load', async () => {
    server.use(
      http.get(`${BASE}/fit/config`, () =>
        HttpResponse.json({ error: { code: 'INTERNAL', message: 'boom' } }, { status: 500 }),
      ),
    );
    renderWithProviders(<SettingsPage onNav={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByText(/Couldn’t load the FIT config/)).toBeInTheDocument(),
    );
  });
});
