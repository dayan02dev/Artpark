/**
 * MSW node server for tests (Vitest). The test setup file starts/stops this and resets the mock
 * DB between cases.
 */
import { setupServer } from 'msw/node';
import { handlers } from './handlers.js';

export const server = setupServer(...handlers);
