/**
 * DevOutbox tests (3.B.1). The dev-only email viewer renders the mock outbox from GET /ops/outbox:
 * a card per email with its subject, recipient, kind badge, body, and timestamp; an OTP row with a
 * redacted body shows "(body redacted)"; the empty state shows when there's nothing. The route is
 * dev-only in App, so this renders the page directly against the seeded MSW outbox.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderApp } from '../test-utils';
import { DevOutbox } from './DevOutbox';
import { seedOutbox } from '../test-support/handlers';
import type { OutboxMessage } from '@artpark/shared-types';

function msg(over: Partial<OutboxMessage>): OutboxMessage {
  return {
    id: 'ob_1',
    to: 'priya@example.com',
    subject: 'We’ve received your application',
    kind: 'application_confirm',
    body: 'Thanks for applying to Perception Engineer at ARTPARK.',
    createdAt: '2026-07-15T10:00:00.000Z',
    ...over,
  };
}

describe('DevOutbox (dev-only email viewer)', () => {
  it('renders a card per email with subject, recipient, kind badge, and body', async () => {
    seedOutbox([
      msg({ id: 'ob_1', kind: 'application_confirm', subject: 'We’ve received your application' }),
      msg({
        id: 'ob_2',
        kind: 'shortlisted',
        subject: 'You’ve been shortlisted for Perception Engineer',
        body: 'Good news — the ARTPARK team has shortlisted your application.',
      }),
    ]);
    renderApp(<DevOutbox />);

    await waitFor(() =>
      expect(screen.getByText('We’ve received your application')).toBeInTheDocument(),
    );
    expect(screen.getByText('You’ve been shortlisted for Perception Engineer')).toBeInTheDocument();
    // Kind badges.
    expect(screen.getByText('Application received')).toBeInTheDocument();
    expect(screen.getByText('Shortlisted')).toBeInTheDocument();
    // Recipient + body.
    expect(screen.getAllByText(/priya@example.com/).length).toBeGreaterThan(0);
    expect(screen.getByText(/shortlisted your application/)).toBeInTheDocument();
  });

  it('shows "(body redacted)" for an OTP message with no body', async () => {
    // OTP messages come back from the server WITHOUT a body (redacted), so omit it entirely.
    const otp: OutboxMessage = {
      id: 'ob_otp',
      to: 'priya@example.com',
      subject: 'Your ARTPARK sign-in code',
      kind: 'otp',
      createdAt: '2026-07-15T10:00:00.000Z',
    };
    seedOutbox([otp]);
    renderApp(<DevOutbox />);
    await waitFor(() => expect(screen.getByText('Your ARTPARK sign-in code')).toBeInTheDocument());
    expect(screen.getByText('(body redacted)')).toBeInTheDocument();
    expect(screen.getByText('Sign-in code')).toBeInTheDocument();
  });

  it('shows the empty state when the outbox is empty', async () => {
    seedOutbox([]);
    renderApp(<DevOutbox />);
    await waitFor(() => expect(screen.getByText(/No emails yet/)).toBeInTheDocument());
  });
});
