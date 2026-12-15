import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp } from '../test-utils';
import { App } from '../App';
import { server } from '../test-support/server';
import { RETURNING_EMAIL, RETURNING_PASSWORD } from '../test-support/handlers';
import { IDENTITY_API_URL } from '../lib/apiClient';
import { loadSession } from '../auth/session';

/**
 * Careers sign-in through ARTPARK single login. The MSW identity stub (src/test-support/handlers.ts)
 * accepts code 123456 for any well-formed email; RETURNING_EMAIL already has RETURNING_PASSWORD. Like
 * Supabase, setting a password revokes the account's earlier tokens, so the /auth/session stub refuses
 * a flow that exchanges the pre-set-password token. localStorage is cleared around every test.
 */

const NEW_PASSWORD = 'Brand#New2026';

/** Sign-in step → email a code (first sign-in, or "forgot") → enter it. */
async function signInWithCode(
  user: UserEvent,
  email: string,
  { forgot = false } = {},
): Promise<void> {
  await user.type(screen.getByLabelText('Email'), email);
  await user.click(
    screen.getByRole('button', {
      name: forgot ? 'Forgot password?' : /first time here\? email me a 6-digit code/i,
    }),
  );
  expect(
    await screen.findByText(`We sent a 6-digit code to ${email}. Enter it below to continue.`),
  ).toBeInTheDocument();
  await user.type(screen.getByLabelText('6-digit code'), '123456');
  await user.click(screen.getByRole('button', { name: /verify & continue/i }));
}

async function choosePassword(user: UserEvent, password: string): Promise<void> {
  await user.type(await screen.findByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Confirm new password'), password);
  await user.click(screen.getByRole('button', { name: /^(create password|save new password)$/i }));
}

/** Everything the page left in web storage. */
function storedValues(): string {
  return [localStorage, sessionStorage]
    .flatMap((s) => Array.from({ length: s.length }, (_, i) => s.getItem(s.key(i) ?? '')))
    .join('\n');
}

describe('SignIn — careers single login', () => {
  it('signs a returning candidate in with email + password and adopts the careers session', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await user.type(screen.getByLabelText('Email'), RETURNING_EMAIL);
    await user.type(screen.getByLabelText('Password'), RETURNING_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    // No profile yet → the wizard's consent gate (the v8 "create your profile next" flow).
    expect(await screen.findByText("Let's build your profile.")).toBeInTheDocument();
    expect(loadSession()?.principal.persona).toBe('candidate');
    // Only the careers session is persisted — never the identity (Supabase) tokens.
    expect(storedValues()).not.toMatch(/sb-(access|refresh)/);
  });

  it('a wrong password points to the 6-digit code option and signs nobody in', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await user.type(screen.getByLabelText('Email'), RETURNING_EMAIL);
    await user.type(screen.getByLabelText('Password'), 'Wrong#Pass1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Wrong email or password. First time here? Use the 6-digit code option.',
    );
    expect(loadSession()).toBeNull();
  });

  it('first sign-in: the code leads to a mandatory password, then the session', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await signInWithCode(user, 'asha@example.com');

    // No password on the account yet → it must be created before anything is signed in.
    expect(
      await screen.findByRole('heading', { name: 'Create your password.' }),
    ).toBeInTheDocument();
    expect(loadSession()).toBeNull();

    // The stub revoked the code's token on set-password, so landing proves the fresh token was used.
    await choosePassword(user, NEW_PASSWORD);
    expect(await screen.findByText("Let's build your profile.")).toBeInTheDocument();
    expect(loadSession()?.principal.persona).toBe('candidate');
  });

  it('keeps "Create password" disabled until every rule passes and both fields match', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });
    await signInWithCode(user, 'asha@example.com');

    const newPassword = await screen.findByLabelText('New password');
    const confirm = screen.getByLabelText('Confirm new password');
    const submit = screen.getByRole('button', { name: 'Create password' });

    await user.type(newPassword, 'brand#new');
    expect(screen.getByText('One uppercase letter (A–Z)').closest('li')).toHaveTextContent(
      '(not yet)',
    );
    await user.type(confirm, 'brand#new');
    expect(submit).toBeDisabled();

    await user.clear(newPassword);
    await user.type(newPassword, NEW_PASSWORD);
    expect(screen.getByText('One uppercase letter (A–Z)').closest('li')).toHaveTextContent(
      '(done)',
    );
    expect(screen.getByText("Passwords don't match.")).toBeInTheDocument();
    expect(submit).toBeDisabled();

    await user.clear(confirm);
    await user.type(confirm, NEW_PASSWORD);
    expect(submit).toBeEnabled();
  });

  it('forgot password: a code leads to a new password even when one is already set', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await signInWithCode(user, RETURNING_EMAIL, { forgot: true });

    expect(await screen.findByRole('heading', { name: 'Set a new password.' })).toBeInTheDocument();
    await choosePassword(user, NEW_PASSWORD);
    expect(await screen.findByText("Let's build your profile.")).toBeInTheDocument();
  });

  it("shows the identity API's message when it rejects the new password (422 weak_password)", async () => {
    const message = "Password doesn't meet the strength requirements.";
    server.use(
      http.post(`${IDENTITY_API_URL}/auth/set-password`, () =>
        HttpResponse.json({ error: { code: 'weak_password', message } }, { status: 422 }),
      ),
    );
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });
    await signInWithCode(user, 'asha@example.com');

    await choosePassword(user, NEW_PASSWORD);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('New password')).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });

  it('a wrong code keeps the candidate on the code step', async () => {
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: /first time here/i }));
    await user.type(await screen.findByLabelText('6-digit code'), '000000');
    await user.click(screen.getByRole('button', { name: /verify & continue/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That code is wrong or has expired');
    expect(screen.getByLabelText('6-digit code')).toBeInTheDocument();
    // Resend waits out its cooldown.
    expect(screen.getByRole('button', { name: /resend code in \d+s/i })).toBeDisabled();
    expect(loadSession()).toBeNull();
  });

  it("shows the identity API's message when it refuses to send a code (disposable email)", async () => {
    const message = 'Disposable email addresses are not allowed.';
    server.use(
      http.post(`${IDENTITY_API_URL}/auth/request-otp`, () =>
        HttpResponse.json({ error: { code: 'disposable_email', message } }, { status: 422 }),
      ),
    );
    const user = userEvent.setup();
    renderApp(<App />, { route: '/signin' });

    await user.type(screen.getByLabelText('Email'), 'asha@mailinator.com');
    await user.click(screen.getByRole('button', { name: /first time here/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });
});
