import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role } from '@artpark/shared-types';
import { PublishSuccess } from './PublishSuccess.js';
import { renderWithProviders } from '../test/renderWithProviders.js';

const liveRole: Role = {
  id: 'r09',
  title: 'Perception Engineer',
  location: 'Bangalore',
  workMode: 'on_site',
  jobType: 'full_time',
  experience: '3_6',
  jobFamily: 'Systems, Hardware & Advanced Engineering',
  status: 'live',
  jd: { summary: 'Build the perception stack.' },
  website: true,
};

describe('PublishSuccess', () => {
  it('confirms the role is live with a prominent "view your role" CTA linking to the careers page', () => {
    renderWithProviders(<PublishSuccess role={liveRole} onNav={vi.fn()} onPreview={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Your role is live.' })).toBeInTheDocument();
    // The primary CTA opens the just-posted role on the careers site, in a new tab.
    const cta = screen.getByRole('link', { name: /View your role on the careers page/i });
    expect(cta).toHaveAttribute('href', 'https://www.artpark.in/careers/roles/r09');
    expect(cta).toHaveAttribute('target', '_blank');
    // Every careers link on the screen points at the role-id-keyed public URL (new tab).
    const links = screen.getAllByRole('link', {
      name: /www\.artpark\.in\/careers\/roles\/r09|View your role/i,
    });
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const l of links) {
      expect(l).toHaveAttribute('href', 'https://www.artpark.in/careers/roles/r09');
      expect(l).toHaveAttribute('target', '_blank');
    }
  });

  it('returns the TIR to their portal: "Back to my posted roles" + "My dashboard"', async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    renderWithProviders(<PublishSuccess role={liveRole} onNav={onNav} onPreview={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Back to my posted roles/i }));
    expect(onNav).toHaveBeenCalledWith('roles');
    await user.click(screen.getByRole('button', { name: /My dashboard/i }));
    expect(onNav).toHaveBeenCalledWith('dashboard');
  });

  it('opens the public preview via onPreview', async () => {
    const user = userEvent.setup();
    const onPreview = vi.fn();
    renderWithProviders(<PublishSuccess role={liveRole} onNav={vi.fn()} onPreview={onPreview} />);
    await user.click(screen.getByRole('button', { name: /Preview/i }));
    await waitFor(() => expect(onPreview).toHaveBeenCalledWith(liveRole));
  });

  it('does not mention Marketing/social in the page content (v1.1 omitted)', () => {
    renderWithProviders(<PublishSuccess role={liveRole} onNav={vi.fn()} onPreview={vi.fn()} />);
    // Scope to the page content (the <main> landmark), not the surrounding sidebar nav — HR legitimately
    // has a "Marketing" nav item (it holds market_role); the point here is the success SCREEN omits the
    // v8 "sent to Marketing for LinkedIn & X" block.
    const main = screen.getByRole('main');
    expect(within(main).queryByText(/Marketing/i)).not.toBeInTheDocument();
  });
});
