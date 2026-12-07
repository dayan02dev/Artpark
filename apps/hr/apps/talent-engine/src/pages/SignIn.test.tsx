import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp } from '../test-utils';
import { App } from '../App';
import { server } from '../test-support/server';
import { loadSession } from '../auth/session';

/**
 * The real candidate email-OTP flow (contract-wired). The test stub (src/test-support/) accepts code
 * 123456 for any well-formed email and returns a candidate AuthSession. localStorage is cleared
 * before/after every test in vitest.setup.ts.
 */
describe('SignIn — candidate email OTP', () => {
  it('walks email → code → session, persists it, and lands on the profile wizard', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    // Step 1: email.
    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: /continue with email/i }));

    // Step 2 appears with the confirmation copy.
    expect(
      await screen.findByText(/we sent a 6-digit code to asha@example.com/i),
    ).toBeInTheDocument();

    // Enter the code and verify.
    await user.type(screen.getByLabelText(/6-digit code/i), '123456');
    await user.click(screen.getByRole('button', { name: /verify & continue/i }));

    // A new candidate (no profile yet) lands on the wizard's consent gate — the v8 "create your
    // profile next" flow. findBy retries until navigation flushes.
    expect(await screen.findByText("Let's build your profile.")).toBeInTheDocument();

    // And the candidate session was persisted.
    const session = loadSession();
    expect(session?.token).toBeTruthy();
    expect(session?.principal.persona).toBe('candidate');
  });

  it('shows an error and stays on the code step when the code is wrong', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: /continue with email/i }));
    await screen.findByLabelText(/6-digit code/i);

    await user.type(screen.getByLabelText(/6-digit code/i), '000000');
    await user.click(screen.getByRole('button', { name: /verify & continue/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/not valid/i);
    expect(loadSession()).toBeNull();
    // Still on the code step.
    expect(screen.getByLabelText(/6-digit code/i)).toBeInTheDocument();
  });

  it('surfaces a validation error from the request step for a bad email', async () => {
    // Force the request endpoint to reject so we exercise the error branch deterministically.
    server.use(
      http.post('*/api/v1/auth/candidate/otp/request', () =>
        HttpResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'A valid email is required.' } },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: /continue with email/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/valid email is required/i);
    // Still on the email step.
    expect(screen.getByRole('button', { name: /continue with email/i })).toBeInTheDocument();
  });
});
