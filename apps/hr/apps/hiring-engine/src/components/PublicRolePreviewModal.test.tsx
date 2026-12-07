import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role } from '@artpark/shared-types';
import { PublicRolePreviewModal } from './PublicRolePreviewModal.js';

const role: Role = {
  id: 'r09',
  title: 'Perception Engineer',
  location: 'Bangalore',
  workMode: 'on_site',
  jobType: 'full_time',
  experience: '3_6',
  jobFamily: 'Systems, Hardware & Advanced Engineering',
  subFamily: 'Robotics Engineering',
  status: 'live',
  jd: { summary: 'Build the perception stack.', about: 'A longer description.' },
};

describe('PublicRolePreviewModal', () => {
  it('renders the role with v8 display labels (code → label)', () => {
    render(<PublicRolePreviewModal role={role} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Perception Engineer' })).toBeInTheDocument();
    expect(screen.getByText('On-site')).toBeInTheDocument(); // on_site → On-site
    expect(screen.getByText('Full-time')).toBeInTheDocument(); // full_time → Full-time
    expect(screen.getByText('3–6 years')).toBeInTheDocument(); // 3_6 → 3–6 years
    expect(screen.getByText('A longer description.')).toBeInTheDocument();
  });

  it('closes on the close button and on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<PublicRolePreviewModal role={role} onClose={onClose} />);

    await user.click(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('does not close when clicking inside the dialog (stopPropagation)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<PublicRolePreviewModal role={role} onClose={onClose} />);
    await user.click(screen.getByRole('heading', { name: 'Perception Engineer' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});
