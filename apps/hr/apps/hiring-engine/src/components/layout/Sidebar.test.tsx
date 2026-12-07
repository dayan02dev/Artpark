import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Sidebar } from './Sidebar.js';
import { HR_USER, HM_USER, type AuthUser } from '../../auth/authContext.js';

describe('Sidebar', () => {
  const baseProps = {
    view: 'dashboard' as const,
    onNav: vi.fn(),
    onSignOut: vi.fn(),
  };

  it('renders the HR v1 menu — no authoring "Post a Role" (CS3: that moved to the hiring manager)', () => {
    render(<Sidebar {...baseProps} user={HR_USER} />);

    // HR-reachable items (Jobs Posted now gates on view_roles).
    for (const label of [
      'Dashboard',
      'Jobs Posted',
      'Applications Received',
      'Candidate Pool',
      'Pipeline',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    // HR no longer authors — the "Post a Role" item is gone.
    expect(screen.queryByText('Post a Role')).not.toBeInTheDocument();

    // v1.1-deferred items must NOT appear
    for (const label of [
      'Role Approvals',
      'Interview Requests',
      'Interviews',
      'Offers & Onboarding',
    ]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }

    expect(screen.getByText('HR PORTAL')).toBeInTheDocument();
  });

  it('hides a capability-gated item when the user lacks the capability (CAN gating)', () => {
    // A degraded user without view_roles / manage_pipeline — mirrors a server CAN change.
    const limited: AuthUser = { ...HR_USER, capabilities: ['view_pool', 'decide_application'] };
    render(<Sidebar {...baseProps} user={limited} />);

    expect(screen.getByText('Dashboard')).toBeInTheDocument(); // ungated
    expect(screen.getByText('Candidate Pool')).toBeInTheDocument(); // view_pool
    expect(screen.getByText('Applications Received')).toBeInTheDocument(); // decide_application
    expect(screen.queryByText('Jobs Posted')).not.toBeInTheDocument(); // view_roles missing
    expect(screen.queryByText('Pipeline')).not.toBeInTheDocument(); // manage_pipeline missing
  });

  it('hides Marketing from a TIR (hrOnly) even though they hold market_role; HR still sees it', () => {
    // HM_USER is a TIR (hiring_manager) WITH market_role — Marketing is a UI-visibility choice, so it
    // must NOT render for the TIR, but the TIR still sees the rest of their portal.
    render(<Sidebar {...baseProps} user={HM_USER} />);
    expect(screen.queryByText('Marketing')).not.toBeInTheDocument();
    expect(screen.getByText('TIR PORTAL')).toBeInTheDocument();
    expect(screen.getByText('Pipeline')).toBeInTheDocument(); // other items intact
    expect(screen.getByText('Post a Role')).toBeInTheDocument(); // TIR-only authoring still there

    // HR, by contrast, DOES see Marketing.
    render(<Sidebar {...baseProps} user={HR_USER} />);
    expect(screen.getByText('Marketing')).toBeInTheDocument();
  });

  it('shows count badges when provided', () => {
    render(<Sidebar {...baseProps} user={HR_USER} roleCount={12} applicationsCount={7} />);
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('calls onSignOut from the sign-out button', () => {
    const onSignOut = vi.fn();
    render(<Sidebar {...baseProps} user={HR_USER} onSignOut={onSignOut} />);
    screen.getByTitle('Sign out').click();
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
