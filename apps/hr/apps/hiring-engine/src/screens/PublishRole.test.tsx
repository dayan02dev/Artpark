import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role } from '@artpark/shared-types';
import { PublishRole } from './PublishRole.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { apiClient } from '../lib/apiClient.js';

const draftRole: Role = {
  id: 'r09',
  title: 'Perception Engineer',
  team: 'Advanced Robotics',
  location: 'Bangalore',
  workMode: 'on_site',
  jobType: 'full_time',
  experience: '3_6',
  jobFamily: 'Systems, Hardware & Advanced Engineering',
  subFamily: 'Robotics Engineering',
  status: 'draft',
  jd: { summary: 'Build the perception stack.' },
  website: false,
};

describe('PublishRole', () => {
  it('renders the website channel ALWAYS ON and social channels as disabled v1.1', () => {
    renderWithProviders(<PublishRole role={draftRole} onNav={vi.fn()} onPublished={vi.fn()} />);

    expect(screen.getByText('ARTPARK Careers site')).toBeInTheDocument();
    expect(screen.getByText('ALWAYS ON')).toBeInTheDocument();

    // Social rows present but marked v1.1 (task decision: disabled social row + v1.1 badge).
    expect(screen.getByText('LinkedIn company page')).toBeInTheDocument();
    expect(screen.getByText('X / Twitter')).toBeInTheDocument();
    // At least one "v1.1" badge is rendered for the deferred channels.
    expect(screen.getAllByText('v1.1').length).toBeGreaterThan(0);
  });

  it('publishes website-only and hands the live role to onPublished', async () => {
    const user = userEvent.setup();
    const onPublished = vi.fn();
    renderWithProviders(<PublishRole role={draftRole} onNav={vi.fn()} onPublished={onPublished} />);

    await user.click(screen.getByRole('button', { name: /Publish to website/i }));

    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce());
    const published = onPublished.mock.calls[0]![0] as Role;
    expect(published.status).toBe('live');
    expect(published.website).toBe(true);
  });

  it('the publish endpoint rejects any social channel with 422 (contract parity)', async () => {
    // The UI never sends social in v1, but the contract-faithful mock enforces it — this guards the
    // invariant that social is v1.1-only.
    const res = await apiClient.POST('/roles/{roleId}/publish', {
      params: { path: { roleId: 'r09' } },
      body: { website: true, social: { linkedin: true, twitter: false } },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(422);
      expect(res.error.code).toBe('INVALID_CHANNEL');
    }
  });
});
