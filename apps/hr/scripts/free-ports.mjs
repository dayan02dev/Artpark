/**
 * scripts/free-ports.mjs — `npm run dev` preflight (cockpit tooling).
 *
 * Kills whatever is still holding the dev ports (API 4000 + Vite 5173/5174) so a stale server
 * from a crashed / Ctrl-C'd run doesn't make the next `npm run dev` die with a raw EADDRINUSE
 * stack trace. No-op when the ports are free.
 *
 * Cross-platform on purpose: resolves the port owners with the OS-native tool (lsof on
 * macOS/Linux, netstat on Windows) and never assumes any single shell. Best-effort — if a lookup
 * or kill fails we log and move on rather than blocking dev; the server's own listen handler
 * (server/src/index.ts) still prints a clean message if a port survives.
 */
import { execFileSync } from 'node:child_process';

const PORTS = [4000, 5173, 5174];
const isWindows = process.platform === 'win32';

/** Run a command, returning stdout (or '' on any failure — a miss is not an error here). */
function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

/** Resolve the set of PIDs currently listening on `port` (empty when the port is free). */
function pidsOnPort(port) {
  const pids = new Set();
  if (isWindows) {
    // `netstat -ano` → columns: Proto  Local  Foreign  State  PID. Match LISTENING on :port.
    const out = run('netstat', ['-ano']);
    for (const line of out.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 5 && cols[3] === 'LISTENING' && cols[1].endsWith(`:${port}`)) {
        const pid = cols[4];
        if (/^\d+$/.test(pid) && pid !== '0') pids.add(pid);
      }
    }
  } else {
    // lsof: TCP listeners on the port. -t → bare PIDs, one per line.
    const out = run('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN']);
    for (const pid of out.split(/\r?\n/)) {
      if (/^\d+$/.test(pid.trim())) pids.add(pid.trim());
    }
  }
  return [...pids];
}

/** Terminate a process cross-platform. Best-effort. */
function killPid(pid) {
  if (isWindows) {
    run('taskkill', ['/PID', pid, '/T', '/F']);
    return;
  }
  try {
    process.kill(Number(pid), 'SIGTERM');
  } catch {
    /* already gone */
  }
}

let freedAny = false;
for (const port of PORTS) {
  const owners = pidsOnPort(port).filter((pid) => pid !== String(process.pid));
  for (const pid of owners) {
    console.log(`[free-ports] port ${port} held by pid ${pid} — terminating stale process`);
    killPid(pid);
    freedAny = true;
  }
}

if (!freedAny) {
  console.log(`[free-ports] ports ${PORTS.join(', ')} are free`);
}
