/**
 * ProfileDetail (PRE.8) — the shared, section-grouped profile view used by BOTH the talent preview
 * (with per-section Edit) and HR's read-only CandidateModal. Asserts it renders every section's fields
 * and that Edit affordances appear only when `onEditSection` is provided.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { ProfileDetail, type ProfileDetailData } from './ProfileDetail.js';

const FULL: ProfileDetailData = {
  firstName: 'Priya',
  lastName: 'Sharma',
  email: 'priya@example.com',
  phone: '9999999999',
  city: 'Bangalore',
  notice: '30',
  workModes: ['on_site', 'hybrid'],
  categories: ['Engineering', 'Product & Design'],
  jobTypes: ['full_time'],
  experience: '4-6',
  workHistory: [
    { title: 'ML Engineer', company: 'Acme', dates: '2023–now', description: 'Perception.' },
  ],
  education: [{ degree: 'BTech CS', school: 'IIT Bombay', years: '2016–2020' }],
  skills: ['Python', 'ROS2'],
  resumeSummary: 'ML engineer',
  orgMatrix: { nonprofit: 'pref', enterprise: 'no' },
  expectedCtc: 30,
  ctcFirm: 'target',
  looking: 'Robotics roles',
  proud: 'Built a perception stack',
  projectLinks: ['https://github.com/priya/demo'],
  projectFiles: [
    { id: 'pf_1.pdf', filename: 'deck.pdf', url: '/api/v1/candidates/c1/projects/pf_1.pdf' },
  ],
};

describe('ProfileDetail', () => {
  it('renders fields across all six sections', () => {
    render(<ProfileDetail profile={FULL} />);
    // Section headings.
    for (const h of [
      'Personal',
      'Location & work',
      'Role preferences',
      'Experience & skills',
      'Career preferences',
      'About you',
    ]) {
      expect(screen.getByLabelText(h)).toBeInTheDocument();
    }
    // A field from each: email, city, an area chip, a work-history heading, a skill, comp, a link.
    expect(screen.getByText('priya@example.com')).toBeInTheDocument();
    expect(screen.getByText('Bangalore')).toBeInTheDocument();
    expect(screen.getByText('Engineering')).toBeInTheDocument();
    expect(screen.getByText(/ML Engineer · Acme/)).toBeInTheDocument();
    expect(screen.getByText('Python')).toBeInTheDocument();
    expect(screen.getByText(/Expected 30 LPA/)).toBeInTheDocument();
    expect(screen.getByText('Built a perception stack')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'deck.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /github\.com\/priya\/demo/ })).toBeInTheDocument();
  });

  it('shows per-section Edit only when onEditSection is provided, and calls it with the step', async () => {
    const onEdit = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<ProfileDetail profile={FULL} onEditSection={onEdit} />);
    const editButtons = screen.getAllByRole('button', { name: /^Edit / });
    expect(editButtons).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: 'Edit Career preferences' }));
    expect(onEdit).toHaveBeenCalledWith(5);

    // Read-only (HR) mode: no Edit affordances.
    rerender(<ProfileDetail profile={FULL} />);
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });

  it('hides compensation when showCompensation is false', () => {
    render(<ProfileDetail profile={FULL} showCompensation={false} />);
    expect(screen.queryByText(/Expected 30 LPA/)).not.toBeInTheDocument();
  });

  it('resolves a project file href via fileHref', () => {
    render(<ProfileDetail profile={FULL} fileHref={(f) => `http://api.test${f.url}`} />);
    expect(screen.getByRole('link', { name: 'deck.pdf' })).toHaveAttribute(
      'href',
      'http://api.test/api/v1/candidates/c1/projects/pf_1.pdf',
    );
  });
});
