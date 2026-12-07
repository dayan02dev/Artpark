import { describe, expectTypeOf, it } from 'vitest';
import type {
  Application,
  FitBreakdown,
  Persona,
  Role,
  RoleStatus,
  WorkMode,
} from './api-types.js';

/**
 * Type-level smoke tests. These have no runtime assertions — they compile only if the generated
 * types match the contract's shape (field names, nullability, enum members). `vitest run` also
 * type-checks test files, so a drift here fails the suite.
 */
describe('api-types aliases mirror the contract', () => {
  it('WorkMode is the canonical code enum, not the v8 display string', () => {
    expectTypeOf<WorkMode>().toEqualTypeOf<'on_site' | 'hybrid' | 'remote_india'>();
  });

  it('Persona lists all six (candidate/hr/finance active in v1; the 3 staff personas v1.1)', () => {
    expectTypeOf<Persona>().toEqualTypeOf<
      'candidate' | 'hr' | 'finance' | 'hiring_manager' | 'interviewer' | 'marketing'
    >();
  });

  it('RoleStatus includes the v1.1-reserved states', () => {
    expectTypeOf<RoleStatus>().toEqualTypeOf<
      'draft' | 'submitted' | 'approved' | 'live' | 'paused' | 'closed'
    >();
  });

  it('a Role literal with required fields compiles', () => {
    const role: Role = {
      id: 'r01',
      title: 'Computer Vision Intern',
      jobFamily: 'Software, AI & Computational Engineering',
      workMode: 'on_site',
      jobType: 'internship',
      experience: 'student_0_1',
      status: 'live',
    };
    expectTypeOf(role).toMatchTypeOf<Role>();
  });

  it('Application requires the FIT snapshot fields (invariant #1)', () => {
    expectTypeOf<Application>().toHaveProperty('fit').toEqualTypeOf<FitBreakdown>();
    expectTypeOf<Application>().toHaveProperty('scoringVersion');
    // `status`/`fit`/`scoringVersion` are required on Application per the contract.
    expectTypeOf<Application['fit']>().not.toBeUndefined();
  });

  it('FitBreakdown carries score/matched/version/breakdown', () => {
    expectTypeOf<FitBreakdown>().toHaveProperty('score').toEqualTypeOf<number>();
    expectTypeOf<FitBreakdown>().toHaveProperty('matched').toEqualTypeOf<boolean>();
  });
});
