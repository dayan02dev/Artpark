import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App.js';
import { renderWithProviders } from '../test/renderWithProviders.js';

/**
 * Plain login (no persona picker): one email+password form. The server resolves the persona and
 * App.tsx routes each account to its portal. HR lands on the HR dashboard; a TIR lands on the same
 * unified portal (labelled "TIR PORTAL") with their own owner-scoped data.
 */
describe('SignIn (plain login, real /auth/hr/login)', () => {
  async function signInAs(
    user: ReturnType<typeof userEvent.setup>,
    email: string,
    password: string,
  ) {
    await user.type(screen.getByLabelText('Work email'), email);
    await user.type(screen.getByLabelText('Password'), password);
    await user.click(screen.getByRole('button', { name: /^Sign in$/i }));
  }

  it('has no persona picker — just an email + password form', () => {
    renderWithProviders(<App />, { user: null });
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    // No persona tiles.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByText(/HR \/ People/i)).not.toBeInTheDocument();
  });

  it('HR signs in and lands on the Dashboard', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInAs(user, 'sumangal@artpark.in', 'artpark-dev');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Welcome back/i })).toBeInTheDocument(),
    );
    expect(screen.getByText(/Welcome back, Sumangal\./)).toBeInTheDocument();
  });

  it('a TIR signs in and lands on the unified portal (TIR PORTAL)', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInAs(user, 'nirav@artpark.in', 'artpark-hm');
    // Same portal as HR, but labelled for the TIR.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Welcome back/i })).toBeInTheDocument(),
    );
    expect(screen.getAllByText(/TIR PORTAL/i).length).toBeGreaterThan(0);
  });

  it('shows an error on wrong credentials and stays on the sign-in screen', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await signInAs(user, 'sumangal@artpark.in', 'wrong-password');
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Incorrect email or password.'),
    );
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
  });
});
