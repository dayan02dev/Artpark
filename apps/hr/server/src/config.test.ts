import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * config.ts parses process.env ONCE at import via a zod schema and fails fast on invalid env. We
 * exercise that by re-importing the module under a mutated env with vi.resetModules(), so each case
 * gets a fresh evaluation of the top-level loadConfig().
 */
async function loadFreshConfig(env: Record<string, string | undefined>) {
  vi.resetModules();
  const prev = process.env;
  process.env = { ...prev, ...env };
  try {
    return (await import('./config.js')).config;
  } finally {
    process.env = prev;
  }
}

async function loadExpectingThrow(env: Record<string, string | undefined>): Promise<Error> {
  vi.resetModules();
  const prev = process.env;
  process.env = { ...prev, ...env };
  try {
    await import('./config.js');
    throw new Error('expected config import to throw');
  } catch (err) {
    return err as Error;
  } finally {
    process.env = prev;
  }
}

describe('config (env validation)', () => {
  const clean = {
    NODE_ENV: undefined,
    PORT: undefined,
    JWT_SECRET: undefined,
    DATABASE_PATH: undefined,
    CORS_ORIGINS: undefined,
    SUPABASE_URL: undefined,
    SUPABASE_ANON_KEY: undefined,
  };
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.resetModules();
  });

  it('applies defaults for a minimal (empty) env', async () => {
    const config = await loadFreshConfig(clean);
    expect(config.NODE_ENV).toBe('development');
    expect(config.PORT).toBe(4000);
    expect(config.isProduction).toBe(false);
    // dev default secret so a fresh checkout boots without ceremony
    expect(typeof config.JWT_SECRET).toBe('string');
    expect(config.JWT_SECRET.length).toBeGreaterThan(0);
  });

  it('treats EMPTY-string optional secrets as unset (a .env with blank placeholders still boots)', async () => {
    // Exactly the production .env shape: blank optional keys must NOT fail .min(1) validation.
    const config = await loadFreshConfig({
      ...clean,
      NODE_ENV: 'production',
      JWT_SECRET: 'a-real-secret',
      OPENROUTER_API_KEY: '',
      SMTP_USER: '',
      SMTP_PASS: '',
      SMTP_FROM: '',
      SUPABASE_URL: '',
      SUPABASE_ANON_KEY: '',
    });
    expect(config.OPENROUTER_API_KEY).toBeUndefined();
    expect(config.SMTP.enabled).toBe(false);
    expect(config.SUPABASE.enabled).toBe(false);
  });

  it('enables single login only when BOTH Supabase settings are set, trimming the URL trailing slash', async () => {
    const config = await loadFreshConfig({
      ...clean,
      SUPABASE_URL: 'https://project.supabase.co/',
      SUPABASE_ANON_KEY: 'anon-key',
    });
    expect(config.SUPABASE).toEqual({
      enabled: true,
      url: 'https://project.supabase.co',
      anonKey: 'anon-key',
    });

    const urlOnly = await loadFreshConfig({
      ...clean,
      SUPABASE_URL: 'https://project.supabase.co',
    });
    expect(urlOnly.SUPABASE.enabled).toBe(false);
  });

  it('rejects a malformed SUPABASE_URL (fails fast instead of 503-ing every sign-in)', async () => {
    const err = await loadExpectingThrow({ ...clean, SUPABASE_URL: 'project.supabase.co' });
    expect(err.message).toMatch(/SUPABASE_URL/);
  });

  it('coerces PORT from a string to a positive integer', async () => {
    const config = await loadFreshConfig({ ...clean, PORT: '8080' });
    expect(config.PORT).toBe(8080);
  });

  it('rejects a non-numeric PORT (fails fast with a clear message)', async () => {
    const err = await loadExpectingThrow({ ...clean, PORT: 'not-a-port' });
    expect(err.message).toMatch(/Invalid environment configuration/);
    expect(err.message).toMatch(/PORT/);
  });

  it('rejects an unknown NODE_ENV', async () => {
    const err = await loadExpectingThrow({ ...clean, NODE_ENV: 'staging' });
    expect(err.message).toMatch(/NODE_ENV/);
  });

  it('REQUIRES JWT_SECRET when NODE_ENV=production (no dev fallback)', async () => {
    const err = await loadExpectingThrow({ ...clean, NODE_ENV: 'production' });
    expect(err.message).toMatch(/JWT_SECRET/);
    expect(err.message).toMatch(/production/);
  });

  it('accepts an explicit JWT_SECRET in production and sets isProduction', async () => {
    const config = await loadFreshConfig({
      ...clean,
      NODE_ENV: 'production',
      JWT_SECRET: 'a-real-production-secret',
    });
    expect(config.JWT_SECRET).toBe('a-real-production-secret');
    expect(config.isProduction).toBe(true);
  });

  it('honours an explicit JWT_SECRET in development (overrides the dev default)', async () => {
    const config = await loadFreshConfig({
      ...clean,
      NODE_ENV: 'development',
      JWT_SECRET: 'custom',
    });
    expect(config.JWT_SECRET).toBe('custom');
  });

  it('defaults CORS_ORIGINS to the two Vite dev servers when unset', async () => {
    const config = await loadFreshConfig(clean);
    expect(config.CORS_ORIGINS).toEqual(['http://localhost:5173', 'http://localhost:5174']);
  });

  it('parses a comma-separated CORS_ORIGINS, trimming whitespace and empties', async () => {
    const config = await loadFreshConfig({
      ...clean,
      CORS_ORIGINS: 'https://a.example, https://b.example ,, ',
    });
    expect(config.CORS_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
  });
});
