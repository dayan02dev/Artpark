/**
 * Typed, validated runtime configuration. Parsed ONCE from `process.env` at import; invalid env
 * fails fast with a clear message instead of surfacing as a mysterious runtime error later.
 *
 * `JWT_SECRET` is required in production; in development/test a stable dev default is allowed so a
 * fresh checkout boots without ceremony (the real secret is set via `.env` — see `.env.example`).
 */
import { z } from 'zod';

const DEV_JWT_SECRET = 'artpark-dev-secret-change-me';

/**
 * Browser origins the API accepts cross-origin requests from in dev — the two Vite dev servers
 * (talent :5173, hiring :5174). Overridable via CORS_ORIGINS (comma-separated) for other setups.
 * Without this, a browser blocks :5173/:5174 → :4000 calls (no Access-Control-Allow-Origin) while
 * curl and supertest still pass because they send no Origin.
 */
const DEV_CORS_ORIGINS = ['http://localhost:5173', 'http://localhost:5174'];

/** Parse a comma-separated CORS_ORIGINS value into a trimmed, non-empty origin list. */
function parseCorsOrigins(raw: string | undefined): string[] {
  if (raw === undefined) return DEV_CORS_ORIGINS;
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

/** Default LLM model id (OpenRouter slug) when `LLM_MODEL` is unset — GLM 5.3 Flash (low token cost). */
const DEFAULT_LLM_MODEL = 'z-ai/glm-5.3-flash';

/**
 * Treat an EMPTY string as "unset". A `.env` file commonly holds blank optional keys (`SMTP_USER=`,
 * `OPENROUTER_API_KEY=`) as placeholders; without this, `.min(1)` on those optional fields would
 * REJECT the empty string and refuse to boot — even though a blank key is exactly how an operator
 * says "this feature is off". Coercing '' → undefined makes `KEY=` behave identically to an absent
 * key (the fallback-safe intent). Applied to every string field via the wrapper below.
 */
const optionalStr = () =>
  z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional());

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    JWT_SECRET: optionalStr(),
    DATABASE_PATH: optionalStr(),
    CORS_ORIGINS: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    // LLM narrative (WS2 step 6). The key is OPTIONAL — absent → the narrative layer falls back
    // silently to the deterministic template. The key is NEVER logged or returned to a client.
    OPENROUTER_API_KEY: optionalStr(),
    LLM_MODEL: optionalStr(),
    // Local object-storage root for candidate project uploads (PRE.6). Defaults to `server/storage`
    // (resolved in the storage service). Swap for a mount/volume in prod; S3 is a v1.1 change.
    STORAGE_DIR: optionalStr(),
    // --- Real email (Gmail SMTP) ---
    // When SMTP_USER + SMTP_PASS are BOTH set, outbound mail is ALSO delivered for real over SMTP
    // (fire-and-forget, in addition to the always-written outbox row). Absent → outbox-only, exactly
    // as before (fallback-safe). SMTP_PASS is a Gmail App Password, never a real account password.
    SMTP_HOST: optionalStr(),
    SMTP_PORT: z.coerce.number().int().positive().optional(),
    SMTP_USER: optionalStr(),
    SMTP_PASS: optionalStr(),
    // The From header for real sends; defaults to SMTP_USER when unset.
    SMTP_FROM: optionalStr(),
    // --- ARTPARK single login (the Supabase Auth project behind the ARTPARK identity API) ---
    // The project URL + its PUBLIC anon key. `POST /auth/session` verifies a browser's Supabase
    // access token against `${SUPABASE_URL}/auth/v1/user`. Either unset → single login is off (that
    // endpoint 503s); every other endpoint is unaffected.
    SUPABASE_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
    SUPABASE_ANON_KEY: optionalStr(),
    // The ARTPARK identity API (AP_os) and the shared secret for its `POST /auth/provision`: how
    // HR-issued staff get their single-login account on first hiring sign-in. Either unset → staff
    // still sign in with their HR password; their identity is just not issued yet.
    IDENTITY_API_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
    HR_PROVISION_KEY: optionalStr(),
  })
  .transform((env) => ({
    ...env,
    // Require a real secret in production; fall back to a dev default otherwise.
    JWT_SECRET: env.JWT_SECRET ?? (env.NODE_ENV === 'production' ? undefined : DEV_JWT_SECRET),
  }))
  .refine((env) => typeof env.JWT_SECRET === 'string', {
    message: 'JWT_SECRET is required when NODE_ENV=production',
    path: ['JWT_SECRET'],
  });

function loadConfig(): {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  JWT_SECRET: string;
  DATABASE_PATH: string | undefined;
  CORS_ORIGINS: string[];
  isProduction: boolean;
  /** The OpenRouter API key, or undefined → the LLM narrative falls back to the template. */
  OPENROUTER_API_KEY: string | undefined;
  /** The LLM model id (OpenRouter slug); defaults to GLM 5.3 Flash. */
  LLM_MODEL: string;
  /** Local object-storage root for project uploads (PRE.6); undefined → the service default. */
  STORAGE_DIR: string | undefined;
  /** Real-SMTP config. `SMTP.enabled` is true only when both user + pass are present. */
  SMTP: {
    enabled: boolean;
    host: string;
    port: number;
    user: string | undefined;
    pass: string | undefined;
    from: string | undefined;
  };
  /**
   * ARTPARK single-login identity provider (Supabase Auth). Enabled only when BOTH the project URL
   * (trailing slash trimmed) and the anon key are set.
   */
  SUPABASE: { enabled: true; url: string; anonKey: string } | { enabled: false };
  IDENTITY_PROVISION: { enabled: true; url: string; key: string } | { enabled: false };
} {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  return {
    NODE_ENV: env.NODE_ENV,
    PORT: env.PORT,
    // Guaranteed a string by the refine above.
    JWT_SECRET: env.JWT_SECRET as string,
    DATABASE_PATH: env.DATABASE_PATH,
    CORS_ORIGINS: parseCorsOrigins(env.CORS_ORIGINS),
    isProduction: env.NODE_ENV === 'production',
    OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
    LLM_MODEL: env.LLM_MODEL ?? DEFAULT_LLM_MODEL,
    STORAGE_DIR: env.STORAGE_DIR,
    SMTP: {
      // Real delivery requires BOTH credentials; either missing → outbox-only (fallback-safe).
      enabled: Boolean(env.SMTP_USER && env.SMTP_PASS),
      host: env.SMTP_HOST ?? 'smtp.gmail.com',
      port: env.SMTP_PORT ?? 465,
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
      from: env.SMTP_FROM ?? env.SMTP_USER,
    },
    SUPABASE:
      env.SUPABASE_URL && env.SUPABASE_ANON_KEY
        ? {
            enabled: true,
            url: env.SUPABASE_URL.replace(/\/+$/, ''),
            anonKey: env.SUPABASE_ANON_KEY,
          }
        : { enabled: false },
    IDENTITY_PROVISION:
      env.IDENTITY_API_URL && env.HR_PROVISION_KEY
        ? {
            enabled: true,
            url: env.IDENTITY_API_URL.replace(/\/+$/, ''),
            key: env.HR_PROVISION_KEY,
          }
        : { enabled: false },
  };
}

export const config = loadConfig();
export type Config = typeof config;
