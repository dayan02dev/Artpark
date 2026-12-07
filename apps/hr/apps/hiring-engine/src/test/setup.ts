/**
 * Vitest setup — jest-dom matchers + the MSW node server lifecycle. The mock DB is reset before
 * each test so cases don't leak state (e.g. a created draft) into one another.
 */
import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { server } from '../mocks/server.js';
import { resetMockDb } from '../mocks/handlers.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => resetMockDb());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
