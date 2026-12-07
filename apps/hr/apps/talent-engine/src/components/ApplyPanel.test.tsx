import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test-utils';
import { App } from '../App';
import { ApplyPanel } from './ApplyPanel';
import { saveSession } from '../auth/session';
import { seedCandidateProfile } from '../test-support/handlers';
import type { AuthSession } from '@artpark/shared-types';

/**
 * ApplyPanel (CS3.5) — applying always uses the signed-in candidate's live profile. The panel has
 * three honest states and NEVER a dead Apply button:
 *   • signed in + live profile   → "Apply with your profile" (real FIT).
 *   • signed in, NO live profile → "Create your profile to apply" → the wizard.
 *   • not signed in              → "Sign in to apply" → SignIn → back to THIS job after verify.
 * Driven against the full App + stateful MSW store (roles fixture provides rol_product_designer).
 */

const JOB = '/roles/rol_product_designer';

const liveSession: AuthSession = {
  token: 'test.can_apply_1.token',
  expiresAt: '2999-01-01T00:00:00.000Z',
  principal: {
    persona: 'candidate',
    candidateId: 'can_apply_1',
    capabilities: ['apply', 'manage_own_profile'],
  },
};

describe('ApplyPanel — three apply states (CS3.5)', () => {
  it('signed-in candidate with a LIVE profile gets the one-click profile apply', async () => {
    saveSession(liveSession);
    seedCandidateProfile({ id: 'can_apply_1', status: 'live', consent: true, profileVersion: 1 });
    renderApp(<App />, { route: JOB });

    expect(
      await screen.findByRole('button', { name: /Apply with your profile/i }),
    ).toBeInTheDocument();
    // No dead/quick-apply affordances.
    expect(screen.queryByText('QUICK APPLY')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign in to apply/i })).not.toBeInTheDocument();
  });

  it('signed-in candidate WITHOUT a live profile gets a "Create your profile" path, not a dead button', async () => {
    saveSession(liveSession);
    // No profile seeded → GET /candidates/me is a 404 → "no profile yet" state.
    const user = userEvent.setup();
    renderApp(<App />, { route: JOB });

    const create = await screen.findByRole('button', { name: /Create your profile/i });
    expect(create).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: /Apply with your profile/i }),
    ).not.toBeInTheDocument();

    // Clicking routes into the profile wizard (the consent gate), not a broken apply.
    await user.click(create);
    expect(await screen.findByText("Let's build your profile.")).toBeInTheDocument();
  });

  it('a NOT-signed-in visitor is sent to sign in and lands BACK on the job after verifying', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: JOB });

    // The job renders with a "Sign in to apply" CTA (no quick-apply form).
    await user.click(await screen.findByRole('button', { name: /Sign in to apply/i }));

    // We're on SignIn now.
    expect(await screen.findByText("Let's get you in.")).toBeInTheDocument();

    // Complete the OTP flow (the test stub accepts 123456 for any well-formed email).
    await user.type(screen.getByLabelText(/email/i), 'returning@example.com');
    await user.click(screen.getByRole('button', { name: /continue with email/i }));
    await screen.findByLabelText(/6-digit code/i);
    await user.type(screen.getByLabelText(/6-digit code/i), '123456');
    await user.click(screen.getByRole('button', { name: /verify & continue/i }));

    // Landed back on THIS job (not dumped on Browse / the wizard) — the role heading is shown again.
    expect(await screen.findByRole('heading', { name: 'Product Designer' })).toBeInTheDocument();
  });

  it('a DEMO role shows "not accepting applications" (disabled, no apply CTA)', () => {
    // Render the panel directly in demo mode — it must not offer any apply path, signed in or not.
    renderApp(<ApplyPanel roleId="r_demo_01" roleTitle="Demo Role" isDemo />, { route: JOB });
    expect(screen.getByTestId('apply-demo')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /Not accepting applications/i });
    expect(btn).toBeDisabled();
    // None of the real apply CTAs are present.
    expect(screen.queryByText(/Apply with your profile/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign in to apply/i })).not.toBeInTheDocument();
  });
});
