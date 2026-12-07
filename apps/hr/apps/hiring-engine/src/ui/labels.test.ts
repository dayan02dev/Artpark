import { describe, it, expect } from 'vitest';
import {
  workModeLabel,
  jobTypeLabel,
  experienceLabel,
  WORK_MODE_OPTIONS,
  EXPERIENCE_BAND_OPTIONS,
} from './labels.js';

describe('enum label layer', () => {
  it('maps work mode codes to v8 labels', () => {
    expect(workModeLabel('on_site')).toBe('On-site');
    expect(workModeLabel('remote_india')).toBe('Remote (India)');
  });

  it('maps job type codes to v8 labels', () => {
    expect(jobTypeLabel('full_time')).toBe('Full-time');
    expect(jobTypeLabel('internship')).toBe('Internship · 6 months');
  });

  it('maps experience bands to v8 labels', () => {
    expect(experienceLabel('student_0_1')).toBe('Student / 0–1 years');
    expect(experienceLabel('7_plus')).toBe('7+ years');
  });

  it('exposes ordered [code, label] option lists for selects', () => {
    expect(WORK_MODE_OPTIONS[0]).toEqual(['on_site', 'On-site']);
    expect(EXPERIENCE_BAND_OPTIONS).toHaveLength(5);
  });
});
