import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test-utils';
import { App } from '../App';
import { saveSession } from '../auth/session';
import { seedCandidateProfile } from '../test-support/handlers';
import type { AuthSession } from '@artpark/shared-types';

/** Browse lists live roles from /public/roles (stubbed in src/test-support/) and filters client-side. */
describe('Browse — live roles', () => {
  it('renders the roles returned by the public endpoint', async () => {
    renderApp(<App />, { route: '/roles' });

    expect(await screen.findByText('Computer Vision Intern (Deep Learning)')).toBeInTheDocument();
    expect(screen.getByText('Robotics Software Engineer')).toBeInTheDocument();
    expect(screen.getByText('Product Designer')).toBeInTheDocument();
  });

  it('filters by work mode', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/roles' });
    await screen.findByText('Robotics Software Engineer');

    // "Remote (India)" narrows to the remote_india role only.
    await user.click(screen.getByRole('button', { name: 'Remote (India)' }));

    expect(screen.getByText('Product Designer')).toBeInTheDocument();
    expect(screen.queryByText('Robotics Software Engineer')).not.toBeInTheDocument();
  });

  it('filters by free-text search', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/roles' });
    await screen.findByText('Robotics Software Engineer');

    await user.type(screen.getByLabelText(/search roles/i), 'vision');
    expect(screen.getByText('Computer Vision Intern (Deep Learning)')).toBeInTheDocument();
    expect(screen.queryByText('Robotics Software Engineer')).not.toBeInTheDocument();
  });

  it('navigates to the role detail when a card is opened', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/roles' });
    const card = (await screen.findByText('Product Designer')).closest('article');
    expect(card).not.toBeNull();

    await user.click(within(card as HTMLElement).getByRole('link', { name: /view role/i }));

    // JobDetail shows the sticky apply card. For a signed-out visitor (CS3.5) that's the
    // "Sign in to apply" CTA, not the removed quick-apply name/email form.
    expect(await screen.findByRole('button', { name: /Sign in to apply/i })).toBeInTheDocument();
    expect(
      within(document.body).getByRole('heading', { name: 'Product Designer' }),
    ).toBeInTheDocument();
  });
});

describe('Browse — matched mode (signed-in live profile, 2.B.3)', () => {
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

  it('shows the recommended header for a live profile but NO score/Matched/why-this-matches', async () => {
    signedInLive();
    renderApp(<App />, { route: '/roles' });

    // Personalised header (not the public "Work at ARTPARK.") — but with no scoring language.
    expect(await screen.findByText('Roles for you.')).toBeInTheDocument();
    expect(screen.getByText('Recommended for you')).toBeInTheDocument();

    // None of the score-derived UI is shown to the candidate.
    expect(screen.queryByText('WHY THIS MATCHES YOU')).not.toBeInTheDocument();
    expect(screen.queryByText('Matched')).not.toBeInTheDocument();
    expect(screen.queryByText('/100')).not.toBeInTheDocument();
  });

  it('keeps the plain public Browse for an anonymous visitor (no FIT, no matched header)', async () => {
    renderApp(<App />, { route: '/roles' });
    expect(await screen.findByText('Work at ARTPARK.')).toBeInTheDocument();
    expect(screen.queryByText('WHY THIS MATCHES YOU')).not.toBeInTheDocument();
  });
});
