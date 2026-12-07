/**
 * @artpark/server — API entrypoint. Opens the database, runs migrations, builds the Express app,
 * and (only when executed directly) starts listening. Importing this module has no side effects
 * beyond definitions, so tests can import it freely; the app factory lives in `./app`.
 */
import { SCORING_VERSION } from '@artpark/shared-types';
import { createApp } from './app.js';
import { config } from './config.js';
import { getDb, checkpointAndClose } from './db/index.js';
import type { Db } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { logError, logInfo } from './logger.js';
import { sweepProvisionalApplications } from './services/fit/index.js';
import { API_VERSION } from './version.js';

/** How often the periodic catch-up sweep re-drives stuck provisional applications (V3.4). */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export { API_VERSION };

/** Human-readable description of this server build (kept for the scaffold smoke test). */
export function describeServer(): string {
  return `ARTPARK API ${API_VERSION} (scoring ${SCORING_VERSION})`;
}

/** Open the app db, migrate it, and build the Express app. */
export function bootstrap(): ReturnType<typeof createApp> {
  const db = getDb();
  runMigrations(db);
  // Catch-up sweep: re-drive any applications left `provisional` by a crash mid-scoring or a prior
  // provider outage. Best-effort and fire-and-forget — a sweep failure must never stop the server
  // booting. (A no-op in normal operation until the v3 flip creates provisional rows.)
  void runStartupSweep(db);
  return createApp({ db });
}

/** Run the one-shot startup catch-up sweep, swallowing any error (booting must not depend on it). */
async function runStartupSweep(db: Db): Promise<void> {
  try {
    await sweepProvisionalApplications(db);
  } catch (err) {
    logError('startup provisional-scoring sweep failed', err);
  }
}

/** Start the HTTP server. */
function start(): void {
  const app = bootstrap();
  const appDb: Db = app.locals.db;
  const server = app.listen(config.PORT, () => {
    logInfo(`${describeServer()} listening on http://localhost:${config.PORT}/api/${API_VERSION}`);
  });

  // Periodic catch-up sweep so a transient LLM outage self-heals without a restart. Only started when
  // run directly (never on import → tests stay side-effect-free), and `.unref()`ed so it never keeps
  // the process alive. Each run is self-contained + error-swallowing (see the runner).
  const sweepTimer = setInterval(() => {
    void sweepProvisionalApplications(getDb()).catch((err: unknown) =>
      logError('periodic provisional-scoring sweep failed', err),
    );
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref();
  // A busy port is an operator problem, not a crash — print a clear fix instead of a raw stack.
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `[fatal] port ${config.PORT} is already in use — a stale server is likely still running.\n` +
          `        Run 'npm run free-ports' to clear ports 4000/5173/5174, then retry 'npm run dev'.`,
      );
      process.exit(1);
    }
    throw err;
  });

  // Graceful shutdown: on a deploy/restart the host sends SIGTERM (or SIGINT from Ctrl-C). Stop
  // accepting new connections, let in-flight requests drain, then checkpoint the WAL into the .db
  // and close it so the on-disk file is consistent for a backup/restart (critical on EC2 + EBS).
  // A hard 10s cap guarantees exit even if a connection hangs.
  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logInfo(`received ${signal} — shutting down gracefully`);
    clearInterval(sweepTimer);
    const force = setTimeout(() => {
      logError('graceful shutdown timed out — forcing exit', signal);
      checkpointAndClose(appDb);
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close(() => {
      checkpointAndClose(appDb);
      logInfo('shutdown complete');
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Only bind a port when run directly (dev/start), never on import (tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  start();
}
