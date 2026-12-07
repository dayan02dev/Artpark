import { setupServer } from 'msw/node';
import { handlers } from './handlers';

// TEST-ONLY MSW node server. Wired in vitest.setup.ts. Not part of the app runtime bundle.
export const server = setupServer(...handlers);
