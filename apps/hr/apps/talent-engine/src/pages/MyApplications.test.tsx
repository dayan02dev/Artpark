/**
 * 2.B.4 tests — apply-with-profile (live candidate) on JobDetail and MyApplications with tone badges.
 * Drives the full App against the stateful test MSW store.
 */
import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test-utils';
import { App } from '../App';
import { saveSession } from '../auth/session';
import { seedCandidateProfile, seedMyApplications } from '../test-support/handlers';
import type { Application, AuthSession } from '@artpark/shared-types';

const LIVE_SESSION: AuthSession = {
  token: 'test.can_test_1.token',
  expiresAt: '2999-01-01T00:00:00.000Z',
  principal: {
    persona: 'candidate',
    candidateId: 'can_test_1',
    capabilities: ['apply', 'manage_own_profile'],
  },
};

function signedInLive(): void {
  saveSession(LIVE_SESSION);
  seedCandidateProfile({ id: 'can_test_1', status: 'live', consent: true, profileVersion: 1 });
}

function appRow(over: Partial<Application>): Application {
  return {
    id: 'app_1',
    roleId: 'rol_product_designer',
    candidateId: 'can_test_1',
    status: 'new',
    scoringStatus: 'complete',
    stage: 'applied',
    fit: {
      score: 82,
      matched: true,
      version: 'fit-v1',
      breakdown: [],
      topReasons: [],
    },
    scoringVersion: 'fit-v1',
    createdAt: '2026-07-14T00:00:00.000Z',
    updatedAt: '2026-07-14T00:00:00.000Z',
    ...over,
  };
}

describe('Apply with your profile (2.B.4)', () => {
  it('a live-profile candidate sees the profile-apply path and submits → real FIT confirmation', async () => {
    const user = userEvent.setup();
    signedInLive();
    renderApp(<App />, { route: '/roles/rol_product_designer' });

    // The ApplyPanel shows the profile path — the one-click "Apply with your profile" button.
    expect(
      await screen.findByRole('button', { name: /Apply with your profile/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText('QUICK APPLY')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Apply with your profile/i }));

    // Confirmation + a link to MyApplications — but NO score shown to the candidate.
    expect(await screen.findByText('Application submitted.')).toBeInTheDocument();
    expect(screen.queryByText('Your FIT for this role')).not.toBeInTheDocument();
    expect(screen.queryByText('82', { exact: false })).not.toBeInTheDocument();
  });

  it('an anonymous visitor is prompted to sign in (not a dead Apply button, no quick-apply form)', async () => {
    // CS3.5: applying always uses a live profile. A signed-out visitor gets a "Sign in to apply" CTA.
    renderApp(<App />, { route: '/roles/rol_product_designer' });
    expect(await screen.findByRole('button', { name: /Sign in to apply/i })).toBeInTheDocument();
    // The removed anonymous name+email quick-apply form is gone.
    expect(screen.queryByText('QUICK APPLY')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Full name/i)).not.toBeInTheDocument();
  });
});

describe('MyApplications (2.B.4)', () => {
  it("lists the candidate's applications with role titles + tone-badged statuses + FIT", async () => {
    saveSession(LIVE_SESSION);
    seedMyApplications([
      appRow({
        id: 'a1',
        roleId: 'rol_product_designer',
        status: 'shortlisted',
        fit: { score: 82, matched: true, version: 'fit-v1', breakdown: [], topReasons: [] },
      }),
      appRow({
        id: 'a2',
        roleId: 'rol_robotics_swe',
        status: 'new',
        fit: { score: 74, matched: true, version: 'fit-v1', breakdown: [], topReasons: [] },
      }),
    ]);
    renderApp(<App />, { route: '/applications' });

    expect(await screen.findByText(/Where you.?ve applied\./)).toBeInTheDocument();
    // Role titles resolved from /public/roles (not raw ids) — await the roles query.
    expect(await screen.findByText('Product Designer')).toBeInTheDocument();
    expect(screen.getByText('Robotics Software Engineer')).toBeInTheDocument();
    // Tone-badged statuses (the label also appears in the per-row timeline now, so allow >1).
    expect(screen.getAllByText('Shortlisted').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Applied').length).toBeGreaterThan(0);
    // The FIT score is NOT shown to the candidate (internal HR/TIR signal).
    expect(screen.queryByText('82', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText('/100')).not.toBeInTheDocument();
  });

  it('never shows a score to the candidate — not even while a v3 application is still provisional', async () => {
    saveSession(LIVE_SESSION);
    seedMyApplications([
      appRow({
        id: 'ap',
        roleId: 'rol_product_designer',
        status: 'new',
        scoringStatus: 'provisional',
        scoringVersion: 'fit-v3',
        fit: { score: 40, matched: false, version: 'fit-v3', breakdown: [], topReasons: [] },
      }),
    ]);
    renderApp(<App />, { route: '/applications' });
    await screen.findByText('Product Designer');
    // No number, no /100, and not even the old "Being evaluated"/"FIT" hints — just the status.
    expect(screen.queryByText('40', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText('/100')).not.toBeInTheDocument();
    expect(screen.queryByText('FIT')).not.toBeInTheDocument();
    expect(screen.queryByText('Being evaluated')).not.toBeInTheDocument();
  });

  it('renders the horizontal status stepper Applied→Shortlisted→Hired (CS2.1)', async () => {
    saveSession(LIVE_SESSION);
    seedMyApplications([
      appRow({
        id: 'a1',
        roleId: 'rol_product_designer',
        status: 'shortlisted',
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-10T00:00:00.000Z',
        fit: { score: 82, matched: true, version: 'fit-v1', breakdown: [], topReasons: [] },
      }),
    ]);
    renderApp(<App />, { route: '/applications' });
    await screen.findByText('Product Designer');

    // The stepper shows the full happy line with all three stages; the current stage is labelled.
    const stepper = screen.getByRole('list', { name: /Application status: Shortlisted/ });
    expect(within(stepper).getByText('Applied')).toBeInTheDocument();
    expect(within(stepper).getByText('Shortlisted')).toBeInTheDocument();
    expect(within(stepper).getByText('Hired')).toBeInTheDocument(); // future stage, hollow
    // Dates under the completed nodes (Applied + the current Shortlisted), from the timeline data.
    expect(within(stepper).getByText(/1 Jul 2026/)).toBeInTheDocument();
    expect(within(stepper).getByText(/10 Jul 2026/)).toBeInTheDocument();
  });

  it('shows Hired as the current stage when the candidate is hired (CS2.1)', async () => {
    saveSession(LIVE_SESSION);
    seedMyApplications([
      appRow({
        id: 'ah',
        roleId: 'rol_product_designer',
        status: 'hired',
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-12T00:00:00.000Z',
        fit: { score: 82, matched: true, version: 'fit-v1', breakdown: [], topReasons: [] },
      }),
    ]);
    renderApp(<App />, { route: '/applications' });
    await screen.findByText('Product Designer');
    const stepper = screen.getByRole('list', { name: /Application status: Hired/ });
    expect(within(stepper).getByText('Hired')).toBeInTheDocument();
    expect(within(stepper).getByText(/12 Jul 2026/)).toBeInTheDocument();
  });

  it('shows the terminal Rejected branch (Applied→Rejected, no Hired) when rejected (CS2.1)', async () => {
    saveSession(LIVE_SESSION);
    seedMyApplications([
      appRow({
        id: 'ar',
        roleId: 'rol_product_designer',
        status: 'rejected',
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-08T00:00:00.000Z',
        fit: { score: 60, matched: false, version: 'fit-v1', breakdown: [], topReasons: [] },
      }),
    ]);
    renderApp(<App />, { route: '/applications' });
    await screen.findByText('Product Designer');
    const stepper = screen.getByRole('list', { name: /Application status: Not selected/ });
    expect(within(stepper).getByText('Applied')).toBeInTheDocument();
    expect(within(stepper).getByText('Not selected')).toBeInTheDocument();
    // Terminal branch — never shows Hired after a rejection.
    expect(within(stepper).queryByText('Hired')).not.toBeInTheDocument();
    expect(within(stepper).queryByText('Shortlisted')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no applications', async () => {
    saveSession(LIVE_SESSION);
    renderApp(<App />, { route: '/applications' });
    expect(await screen.findByText('No applications yet.')).toBeInTheDocument();
  });

  it('prompts an anonymous visitor to sign in', async () => {
    renderApp(<App />, { route: '/applications' });
    expect(
      await screen.findByText(/Sign in to see the roles you.?ve applied to and their status\./),
    ).toBeInTheDocument();
  });

  it('a profile-incomplete row shows no score hint (the candidate never sees scoring state)', async () => {
    saveSession(LIVE_SESSION);
    seedMyApplications([
      appRow({
        id: 'a3',
        roleId: 'rol_product_designer',
        status: 'new',
        fit: {
          score: 0,
          matched: false,
          version: 'fit-v1',
          breakdown: [],
          topReasons: [],
          profileIncomplete: true,
        },
      }),
    ]);
    renderApp(<App />, { route: '/applications' });
    const row = (await screen.findByText('Product Designer')).closest(
      '[role="button"]',
    ) as HTMLElement;
    // No internal scoring state leaks to the candidate — not "Profile incomplete", not a number.
    expect(within(row).queryByText('Profile incomplete')).not.toBeInTheDocument();
    expect(within(row).queryByText('FIT')).not.toBeInTheDocument();
  });
});
