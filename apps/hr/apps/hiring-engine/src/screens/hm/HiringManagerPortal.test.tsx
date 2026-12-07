/**
 * Hiring Manager portal tests (CS3.2) — the My Roles list + the Post-a-Role authoring (shared PostRole
 * reused with the HM shell), driven as a signed-in hiring manager.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { HiringManagerPortal } from './HiringManagerPortal.js';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { HM_USER } from '../../auth/authContext.js';
import { server } from '../../mocks/server.js';

const BASE = '*/api/v1';
const asHm = { user: HM_USER };

describe('HiringManagerPortal', () => {
  it('lists the HM roles with their approval status', async () => {
    server.use(
      http.get(`${BASE}/roles`, () =>
        HttpResponse.json({
          items: [
            {
              id: 'r1',
              title: 'Robotics Engineer',
              team: 'Advanced Robotics',
              location: 'Bangalore',
              workMode: 'hybrid',
              jobType: 'full_time',
              experience: '5_9',
              jobFamily: 'Systems, Hardware & Advanced Engineering',
              subFamily: 'Robotics Engineering',
              status: 'submitted',
              latestApproval: {
                roundNumber: 1,
                status: 'pending',
                submittedAt: '2026-07-29T00:00:00Z',
              },
              website: false,
              applicationsCount: 0,
              matchesCount: 0,
              createdAt: '2026-07-29T00:00:00Z',
              updatedAt: '2026-07-29T00:00:00Z',
            },
          ],
          total: 1,
        }),
      ),
    );
    renderWithProviders(<HiringManagerPortal onSignOut={vi.fn()} />, asHm);
    await waitFor(() => expect(screen.getByText('Robotics Engineer')).toBeInTheDocument());
    // The status badge for a submitted role reads "Awaiting approval".
    expect(screen.getByText(/Awaiting approval/i)).toBeInTheDocument();
  });

  it('shows the empty state + a Post-a-role CTA when the HM has no roles', async () => {
    server.use(http.get(`${BASE}/roles`, () => HttpResponse.json({ items: [], total: 0 })));
    renderWithProviders(<HiringManagerPortal onSignOut={vi.fn()} />, asHm);
    await waitFor(() => expect(screen.getByText(/No roles yet/i)).toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: /Post a role/i }).length).toBeGreaterThan(0);
  });

  it('surfaces a returned role’s finance comments', async () => {
    server.use(
      http.get(`${BASE}/roles`, () =>
        HttpResponse.json({
          items: [
            {
              id: 'r2',
              title: 'Staff Robotics Engineer',
              workMode: 'hybrid',
              jobType: 'full_time',
              experience: '7_plus',
              jobFamily: 'Systems, Hardware & Advanced Engineering',
              subFamily: 'Robotics Engineering',
              status: 'draft',
              latestApproval: {
                roundNumber: 1,
                status: 'decided',
                decision: 'changes_requested',
                financeComments: 'Bring the band under 40.',
                submittedAt: '2026-07-29T00:00:00Z',
              },
              website: false,
              applicationsCount: 0,
              matchesCount: 0,
              createdAt: '2026-07-29T00:00:00Z',
              updatedAt: '2026-07-29T00:00:00Z',
            },
          ],
          total: 1,
        }),
      ),
    );
    renderWithProviders(<HiringManagerPortal onSignOut={vi.fn()} />, asHm);
    await waitFor(() => expect(screen.getByText(/changes requested/i)).toBeInTheDocument());
    expect(screen.getByText(/Bring the band under 40/i)).toBeInTheDocument();
  });

  it('navigates to Post a Role — the full authoring form (with the AI draft box)', async () => {
    server.use(http.get(`${BASE}/roles`, () => HttpResponse.json({ items: [], total: 0 })));
    const user = userEvent.setup();
    renderWithProviders(<HiringManagerPortal onSignOut={vi.fn()} />, asHm);
    await waitFor(() => expect(screen.getByText(/No roles yet/i)).toBeInTheDocument());

    // Click "Post a role" (the topbar action) → the authoring screen.
    const buttons = screen.getAllByRole('button', { name: /Post a role/i });
    await user.click(buttons[0]!);

    // The shared PostRole authoring form renders inside the HM shell: the AI draft box + the JD form.
    await waitFor(() =>
      expect(screen.getByLabelText(/Describe the role to generate a JD/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /Generate JD/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Role title/i)).toBeInTheDocument();
    // The submit CTA goes to finance (not publish).
    expect(screen.getByRole('button', { name: /Publish role/i })).toBeInTheDocument();
  });

  it('creates a draft from the form and opens the submit-to-finance modal', async () => {
    server.use(http.get(`${BASE}/roles`, () => HttpResponse.json({ items: [], total: 0 })));
    const user = userEvent.setup();
    renderWithProviders(<HiringManagerPortal onSignOut={vi.fn()} />, asHm);
    await waitFor(() => expect(screen.getByText(/No roles yet/i)).toBeInTheDocument());
    await user.click(screen.getAllByRole('button', { name: /Post a role/i })[0]!);

    // Fill the required fields.
    await user.type(await screen.findByLabelText(/Role title/i), 'Perception Engineer');
    await user.type(screen.getByLabelText(/One-line summary/i), 'Build the perception stack.');
    await user.selectOptions(
      screen.getByLabelText(/Job Family/i),
      'Systems, Hardware & Advanced Engineering',
    );
    await user.selectOptions(await screen.findByLabelText(/Sub-Family/i), 'Robotics Engineering');
    await user.click(screen.getByRole('button', { name: /Publish role/i }));

    // The submit-for-finance modal opens (the draft was created via POST /roles as HM).
    const dialog = await screen.findByRole('dialog', { name: /Publish role/i });
    expect(within(dialog).getByLabelText(/Proposed band minimum/i)).toBeInTheDocument();
  });
});
