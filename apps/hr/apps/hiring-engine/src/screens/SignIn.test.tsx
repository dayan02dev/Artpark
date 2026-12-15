import { afterEach, describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { App } from '../App.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';
import { IDENTITY_API_URL } from '../lib/apiClient.js';
import {
  CANDIDATE_EMAIL,
  CANDIDATE_PASSWORD,
  HM_EMAIL,
  HM_PASSWORD,
  HR_EMAIL,
  HR_HANDOFF_CODE,
  HR_PASSWORD,
  NEW_TIR_EMAIL,
  mockHrLogins,
} from '../mocks/handlers.js';

/**
 * Staff sign-in through ARTPARK single login. No persona picker: the server resolves the persona from
 * the staff record and App.tsx routes each account to its portal. Passwords go to the HR server's
 * `/auth/hr/login`, code requests to `/auth/hr/otp/request`; the MSW identity stub accepts code 123456
 * for any email. Like Supabase, setting a password revokes the account's earlier tokens, so the
 * `/auth/session` stub refuses a flow that exchanges the pre-set-password token — the portal opens only
 * through `/auth/hr/login` with the new password. Staff signed in on the central ARTPARK sign-in page
 * arrive as `/#handoff=<code>`; the `/auth/handoff/redeem` stub honours HR_HANDOFF_CODE once.
 */

const NEW_PASSWORD = 'Brand#New2026';

async function signInWithPassword(user: UserEvent, email: string, password: string) {
  await user.type(screen.getByLabelText('Work email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

/** Sign-in step → email a code (first sign-in, or "forgot") → enter it. */
async function signInWithCode(user: UserEvent, email: string, { forgot = false } = {}) {
  await user.type(screen.getByLabelText('Work email'), email);
  await user.click(
    screen.getByRole('button', { name: forgot ? 'Forgot password?' : /first time here/i }),
  );
  await user.type(await screen.findByLabelText('6-digit code'), '123456');
  await user.click(screen.getByRole('button', { name: /verify & continue/i }));
}

async function choosePassword(user: UserEvent, password: string) {
  await user.type(await screen.findByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Confirm new password'), password);
  await user.click(screen.getByRole('button', { name: /^(create password|save new password)$/i }));
}

const findDashboard = () => screen.findByRole('heading', { name: /Welcome back/i });

describe('SignIn (staff, ARTPARK single login)', () => {
  it('has no persona picker — work email + password, with the code options', () => {
    renderWithProviders(<App />, { user: null });
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Forgot password?' })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('HR signs in with email + password and lands on the Dashboard', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithPassword(user, HR_EMAIL, HR_PASSWORD);
    expect(await findDashboard()).toBeInTheDocument();
    expect(screen.getByText(/Welcome back, Sumangal\./)).toBeInTheDocument();
    expect(mockHrLogins()).toEqual([{ email: HR_EMAIL, password: HR_PASSWORD }]);
  });

  it('a TIR signs in and lands on the unified portal (TIR PORTAL)', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithPassword(user, HM_EMAIL, HM_PASSWORD);
    expect(await findDashboard()).toBeInTheDocument();
    expect(screen.getAllByText(/TIR PORTAL/i).length).toBeGreaterThan(0);
  });

  it('a wrong password points to the code option and stays on sign-in', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithPassword(user, HR_EMAIL, 'Wrong#Pass1');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Wrong email or password. First time here? Use the 6-digit code option.',
    );
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
  });

  it("an account without staff access sees the server's message (403 NO_PORTAL_ACCESS)", async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithPassword(user, CANDIDATE_EMAIL, CANDIDATE_PASSWORD);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This account doesn't have access to the hiring portal. Ask ARTPARK HR to add you.",
    );
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
  });

  it('first sign-in: the code leads to a mandatory password, then the portal', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithCode(user, NEW_TIR_EMAIL);

    // No password on the account yet → it must be created before the portal opens.
    expect(
      await screen.findByRole('heading', { name: 'Create your password.' }),
    ).toBeInTheDocument();
    // The stub revoked the code's token on set-password, so landing proves the fresh token was used.
    await choosePassword(user, NEW_PASSWORD);
    expect(await findDashboard()).toBeInTheDocument();
    expect(mockHrLogins()).toEqual([{ email: NEW_TIR_EMAIL, password: NEW_PASSWORD }]);
  });

  it('forgot password: a code leads to a new password even when one is already set', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithCode(user, HR_EMAIL, { forgot: true });

    expect(await screen.findByRole('heading', { name: 'Set a new password.' })).toBeInTheDocument();
    await choosePassword(user, NEW_PASSWORD);
    expect(await findDashboard()).toBeInTheDocument();
    expect(mockHrLogins()).toEqual([{ email: HR_EMAIL, password: NEW_PASSWORD }]);
  });

  it("shows the identity API's message when it rejects the new password (422 weak_password)", async () => {
    const message = "Password doesn't meet the strength requirements.";
    server.use(
      http.post(`${IDENTITY_API_URL}/auth/set-password`, () =>
        HttpResponse.json({ error: { code: 'weak_password', message } }, { status: 422 }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInWithCode(user, NEW_TIR_EMAIL);

    await choosePassword(user, NEW_PASSWORD);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('heading', { name: 'Create your password.' })).toBeInTheDocument();
  });
});

describe('SignIn (hand-off from the central ARTPARK sign-in page)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('a #handoff code signs the staff member straight in, and the code leaves the URL', async () => {
    window.location.hash = `#handoff=${HR_HANDOFF_CODE}`;
    renderWithProviders(<App />, { user: null });

    expect(window.location.hash).toBe('');
    expect(await findDashboard()).toBeInTheDocument();
    expect(screen.getByText(/Welcome back, Sumangal\./)).toBeInTheDocument();
    expect(mockHrLogins()).toEqual([]);
  });

  it("an expired code shows the server's message on the sign-in form", async () => {
    window.location.hash = '#handoff=stale-code';
    renderWithProviders(<App />, { user: null });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This sign-in link has expired. Please sign in again.',
    );
    expect(window.location.hash).toBe('');
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeEnabled();
  });
});
