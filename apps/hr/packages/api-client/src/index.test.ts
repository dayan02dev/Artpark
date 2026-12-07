import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CLIENT_SCORING_VERSION,
  DEFAULT_API_BASE_URL,
  createClient,
  type ApiResult,
} from './index.js';
import type { PublicRole, Role } from '@artpark/shared-types';

describe('@artpark/api-client public surface', () => {
  it('exposes the default API base URL and scoring version', () => {
    expect(DEFAULT_API_BASE_URL).toBe('http://localhost:4000/api/v1');
    expect(CLIENT_SCORING_VERSION).toBe('fit-v1');
  });
});

/**
 * Type-level checks: the client's response types ARE the shared-types contract types (no
 * duplication). These have no runtime effect — they fail the build if the inference drifts.
 */
describe('type reuse (no duplicated types)', () => {
  it('infers contract types for path params, bodies, and responses', () => {
    const client = createClient({ fetch: (() => undefined) as unknown as typeof fetch });

    // GET /roles/{roleId} → ApiResult<Role>
    const roleCall = client.GET('/roles/{roleId}', { params: { path: { roleId: 'r01' } } });
    expectTypeOf(roleCall).resolves.toEqualTypeOf<ApiResult<Role>>();

    // GET /public/roles → ApiResult<{ items: PublicRole[]; total: number }>
    const listCall = client.GET('/public/roles', {});
    expectTypeOf(listCall).resolves.toMatchTypeOf<
      ApiResult<{ items: PublicRole[]; total: number }>
    >();

    // POST /applications requires the typed ApplicationCreate body ({ roleId }).
    void client.POST('/applications', { body: { roleId: 'r01' } }); // compiles
    // @ts-expect-error — roleId is required; an empty body must not typecheck.
    void client.POST('/applications', { body: {} });
    // @ts-expect-error — an unknown path must not typecheck.
    void client.GET('/not-a-real-path', {});
  });
});
