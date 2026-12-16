import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { server } from './src/test-support/server';
import {
  resetCandidateProfile,
  resetIdentity,
  resetMyApplications,
  resetOutbox,
} from './src/test-support/handlers';

// TEST-ONLY MSW: intercept the contract endpoints so component tests are hermetic (no real server).
// Handlers live in src/test-support/. Unhandled requests error so a missing stub is loud.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));

// Per-test isolation — prevents cross-file pollution (a leaked session or a pending handler
// override making a later test's navigation assertion flaky under full-suite load).
beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetCandidateProfile();
  resetMyApplications();
  resetOutbox();
  resetIdentity();
  localStorage.clear();
});

afterAll(() => server.close());
