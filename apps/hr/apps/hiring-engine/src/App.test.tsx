import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App.js';
import { renderWithProviders } from './test/renderWithProviders.js';
import { HR_EMAIL, HR_PASSWORD } from './mocks/handlers.js';

describe('App auth gate', () => {
  it('shows the plain staff sign-in when signed out (no persona picker)', () => {
    renderWithProviders(<App />, { user: null });
    expect(screen.getByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
    // Plain login — email + password, no persona tiles.
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('signs in as HR and lands on the Dashboard', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />, { user: null });
    await user.type(screen.getByLabelText('Work email'), HR_EMAIL);
    await user.type(screen.getByLabelText('Password'), HR_PASSWORD);
    await user.click(screen.getByRole('button', { name: /^Sign in$/i }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Welcome back/i })).toBeInTheDocument(),
    );
  });

  it('renders the Dashboard when already signed in', async () => {
    renderWithProviders(<App />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /Welcome back/i })).toBeInTheDocument(),
    );
  });
});
