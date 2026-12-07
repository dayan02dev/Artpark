/**
 * ScheduleInterviewDialog tests (contract 1.16.0). Asserts: the org Calendly link renders with a Copy
 * control, "Mark as invited to interview" POSTs the invite (moving the app to the interview stage),
 * and — when no link is configured — the dialog points HR to Settings instead of showing a link.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ScheduleInterviewDialog } from './ScheduleInterviewDialog.js';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { server } from '../../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

function withLink(url = 'https://calendly.com/sanjayhc789/30min') {
  server.use(
    http.get(`${BASE}/settings/interview`, () =>
      HttpResponse.json({ schedulingUrl: url, message: 'Pick any slot.' }),
    ),
  );
}

describe('ScheduleInterviewDialog', () => {
  it('shows the Calendly link + Copy, and posting the invite moves the app to interviewing', async () => {
    withLink();
    let invited = false;
    server.use(
      http.post(`${BASE}/applications/:applicationId/interview-invite`, () => {
        invited = true;
        return HttpResponse.json({
          application: { id: 'app_1', stage: 'interviewing', status: 'shortlisted' },
          schedulingUrl: 'https://calendly.com/sanjayhc789/30min',
        });
      }),
    );
    renderWithProviders(
      <ScheduleInterviewDialog
        applicationId="app_1"
        roleId="r1"
        candidateName="Priya Sharma"
        alreadyInvited={false}
        onClose={vi.fn()}
      />,
    );
    // The link renders.
    await waitFor(() =>
      expect(screen.getByText('https://calendly.com/sanjayhc789/30min')).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /^copy$/i })).toBeInTheDocument();
    // Mark invited → POSTs.
    await userEvent.click(screen.getByRole('button', { name: /mark as invited to interview/i }));
    await waitFor(() => expect(invited).toBe(true));
    expect(await screen.findByText(/moved to interview/i)).toBeInTheDocument();
  });

  it('points HR to Settings when no scheduling link is configured', async () => {
    server.use(
      http.get(`${BASE}/settings/interview`, () =>
        HttpResponse.json({ schedulingUrl: '', message: '' }),
      ),
    );
    const onGoToSettings = vi.fn();
    renderWithProviders(
      <ScheduleInterviewDialog
        applicationId="app_1"
        roleId="r1"
        candidateName="Priya Sharma"
        alreadyInvited={false}
        onClose={vi.fn()}
        onGoToSettings={onGoToSettings}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/no scheduling link set yet/i)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByRole('button', { name: /settings → interview scheduling/i }));
    expect(onGoToSettings).toHaveBeenCalledTimes(1);
  });
});
