import { describe, it, expect } from 'vitest';
import type { PublicRole } from '@artpark/shared-types';
import {
  categoryOf,
  companyOf,
  companyShortOf,
  experienceLabel,
  jobTypeLabel,
  postedAgo,
  tagsOf,
  workModeLabel,
} from './roleView';

function role(overrides: Partial<PublicRole> = {}): PublicRole {
  return {
    id: 'rol_x',
    title: 'Test Role',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Software Engineering',
    ...overrides,
  };
}

describe('roleView — contract → v8 display mapping', () => {
  it('maps enum codes to the v8 human labels', () => {
    expect(workModeLabel(role({ workMode: 'remote_india' }))).toBe('Remote (India)');
    expect(jobTypeLabel(role({ jobType: 'internship' }))).toBe('Internship');
    expect(experienceLabel(role({ experience: 'student_0_1' }))).toBe('Student / 0–1 years');
  });

  it('derives the external Browse category from the WTW job family', () => {
    expect(categoryOf(role({ jobFamily: 'Software, AI & Computational Engineering' }))).toBe(
      'Engineering',
    );
    expect(categoryOf(role({ jobFamily: 'Design, Human Factors & User Experience' }))).toBe(
      'Product & Design',
    );
    expect(
      categoryOf(role({ jobFamily: 'Executive Leadership, Strategy & Venture Creation' })),
    ).toBe('Leadership');
  });

  it('builds a company short badge from the team, else falls back to AP', () => {
    expect(companyShortOf(role({ team: 'Healthcare AI' }))).toBe('HA');
    // No team → the ARTPARK fallback badge.
    expect(companyShortOf(role())).toBe('AP');
    expect(companyOf(role())).toBe('ARTPARK @ IISc');
  });

  it('collects subFamily + team as display tags', () => {
    expect(tagsOf(role({ subFamily: 'Robotics Engineering', team: 'Advanced Robotics' }))).toEqual([
      'Robotics Engineering',
      'Advanced Robotics',
    ]);
  });

  it('renders a coarse relative posted time', () => {
    const now = new Date('2026-07-15T00:00:00.000Z');
    expect(postedAgo(role({ postedAt: '2026-07-15T00:00:00.000Z' }), now)).toBe('Today');
    expect(postedAgo(role({ postedAt: '2026-07-14T00:00:00.000Z' }), now)).toBe('1 day ago');
    expect(postedAgo(role({ postedAt: '2026-07-01T00:00:00.000Z' }), now)).toBe('2 weeks ago');
    // No postedAt → no relative-time string.
    expect(postedAgo(role(), now)).toBe('');
  });
});
