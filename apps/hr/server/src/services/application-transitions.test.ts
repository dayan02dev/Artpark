/**
 * Shared application-transition machine (CS2.1) — the single source of truth both the decision PATCH
 * and the pipeline move use, so status + stage can never disagree. Legal transitions:
 * shortlisted→hired yes; rejected→hired no; hired/rejected terminal.
 */
import { describe, expect, it } from 'vitest';
import type { ApplicationStatus } from '@artpark/shared-types';
import {
  assertLegalStatusTransition,
  STATUS_TO_STAGE,
  STAGE_TO_STATUS,
  notifyEventForStatus,
} from './application-transitions.js';

describe('assertLegalStatusTransition', () => {
  it('allows the legal path new→reviewed→shortlisted→hired', () => {
    expect(() => assertLegalStatusTransition('new', 'shortlisted')).not.toThrow();
    expect(() => assertLegalStatusTransition('reviewed', 'shortlisted')).not.toThrow();
    expect(() => assertLegalStatusTransition('shortlisted', 'hired')).not.toThrow();
    expect(() => assertLegalStatusTransition('new', 'rejected')).not.toThrow();
    expect(() => assertLegalStatusTransition('shortlisted', 'rejected')).not.toThrow();
  });

  it('allows a no-op (same status) even from a terminal state', () => {
    expect(() => assertLegalStatusTransition('hired', 'hired')).not.toThrow();
    expect(() => assertLegalStatusTransition('rejected', 'rejected')).not.toThrow();
  });

  it('rejects hired from anything but shortlisted (422)', () => {
    for (const from of ['new', 'reviewed', 'rejected'] as ApplicationStatus[]) {
      expect(() => assertLegalStatusTransition(from, 'hired')).toThrowError(
        /INVALID_STATUS_TRANSITION|Cannot move/,
      );
    }
  });

  it('treats hired and rejected as terminal (no transition out)', () => {
    for (const to of ['reviewed', 'shortlisted', 'hired'] as ApplicationStatus[]) {
      if (to !== 'hired') expect(() => assertLegalStatusTransition('hired', to)).toThrow();
      expect(() => assertLegalStatusTransition('rejected', to)).toThrow();
    }
  });
});

describe('status ↔ stage bijection (both writers agree)', () => {
  it('STATUS_TO_STAGE maps each status to its stage', () => {
    expect(STATUS_TO_STAGE).toMatchObject({
      new: 'applied',
      reviewed: 'applied',
      shortlisted: 'shortlisted',
      rejected: 'rejected',
      hired: 'hired',
    });
  });

  it('STAGE_TO_STATUS is the inverse for the v1 stages (hired stage → hired status)', () => {
    expect(STAGE_TO_STATUS).toMatchObject({
      applied: 'reviewed',
      shortlisted: 'shortlisted',
      hired: 'hired',
      rejected: 'rejected',
    });
  });

  it('notifyEventForStatus fires only for shortlisted/rejected/hired', () => {
    expect(notifyEventForStatus('shortlisted')).toBe('application.shortlisted');
    expect(notifyEventForStatus('rejected')).toBe('application.rejected');
    expect(notifyEventForStatus('hired')).toBe('application.hired');
    expect(notifyEventForStatus('new')).toBeUndefined();
    expect(notifyEventForStatus('reviewed')).toBeUndefined();
  });
});
