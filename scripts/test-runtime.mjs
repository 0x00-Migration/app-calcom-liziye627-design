import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { getStartupStatus, markNotReady, markReady } from '../src/status.js';

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'acde-runtime-test-'));
process.env.ACDE_APP_DATA = dataDir;
const pgDataDir = path.join(dataDir, 'postgres-data');
await fs.mkdir(pgDataDir, { recursive: true });

const {
  assertNativePlatform,
  clearStalePostgresSocket,
  clearStalePostmasterPid,
  createLifecycle,
  inspectPostmasterPid,
  isRuntimeReady,
  startPostgres,
  terminateChild,
  waitForExit,
  waitForNext,
} = await import('../src/runtime.js');

after(async () => {
  await fs.rm(dataDir, { recursive: true, force: true });
});

async function withNextServer(handler, check) {
  const server = http.createServer(handler);
  server.listen(3100 + (process.pid % 1000), '127.0.0.1');
  await once(server, 'listening');
  try {
    await check();
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('revokes startup readiness without losing recorded phases', () => {
  markReady();
  assert.equal(getStartupStatus().ready, true);

  markNotReady();

  assert.equal(getStartupStatus().ready, false);
  markReady();
});

test('removes a malformed stale postmaster.pid before PostgreSQL starts', async () => {
  const pidFile = path.join(pgDataDir, 'postmaster.pid');
  await fs.writeFile(pidFile, 'not-a-pid\n');

  await clearStalePostmasterPid();

  await assert.rejects(fs.access(pidFile), { code: 'ENOENT' });
});

test('does not wait after a child has already exited from a signal', async () => {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = 'SIGTERM';

  const result = await Promise.race([
    waitForExit(child, 250).then(() => 'exited'),
    new Promise((resolve) => setTimeout(() => resolve('timed-out'), 50)),
  ]);

  assert.equal(result, 'exited');
});

test('does not report Next.js ready for an unrelated HTTP 404 response', async () => {
  await withNextServer((_request, response) => {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not the Cal.diy server');
  }, async () => {
    await assert.rejects(
      waitForNext(undefined, undefined, { timeoutMs: 150, intervalMs: 10, requestTimeoutMs: 50 }),
      /did not become ready/,
    );
  });
});

test('reports Next.js ready for its NextAuth CSRF response', async () => {
  await withNextServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ csrfToken: 'test-token' }));
  }, async () => {
    await waitForNext(undefined, undefined, { timeoutMs: 500, intervalMs: 10, requestTimeoutMs: 100 });
  });
});

function livePostgresOptions(overrides = {}) {
  return {
    platform: 'linux',
    kill: () => {},
    readCmdline: async () => '/usr/lib/postgresql/19/bin/postgres\u0000-D\u0000postgres-data\u0000',
    readCwd: async () => pgDataDir,
    ...overrides,
  };
}

test('reads the live PostgreSQL port and socket directory for restart reuse', async () => {
  const pidFile = path.join(pgDataDir, 'postmaster.pid');
  const socketDir = path.join(dataDir, 'postgres-socket');
  await fs.writeFile(pidFile, `4242\n${pgDataDir}\n1700000000\n55432\n${socketDir}\n127.0.0.1\n`);

  const result = await inspectPostmasterPid(pidFile, pgDataDir, livePostgresOptions());

  assert.equal(result.state, 'active');
  assert.equal(result.pid, 4242);
  assert.equal(result.port, 55432);
  assert.equal(result.socketDir, socketDir);
});

test('classifies a live PID reused by an unrelated process as stale', async () => {
  const pidFile = path.join(pgDataDir, 'postmaster.pid');
  await fs.writeFile(pidFile, `4242\n${pgDataDir}\n1700000000\n55432\n`);

  const result = await inspectPostmasterPid(pidFile, pgDataDir, livePostgresOptions({
    readCmdline: async () => '/usr/bin/node\u0000server.js\u0000',
  }));

  assert.equal(result.state, 'stale');
  assert.equal(result.reason, 'unrelated-process');
});

test('preserves socket files owned by a live PostgreSQL process', async () => {
  const socketDir = path.join(dataDir, 'postgres-socket');
  const port = 55432 + (process.pid % 1000);
  const socketFile = path.join(socketDir, `.s.PGSQL.${port}`);
  const lockFile = `${socketFile}.lock`;
  await fs.mkdir(socketDir, { recursive: true });
  await fs.writeFile(socketFile, 'socket');
  await fs.writeFile(lockFile, `4242\n${pgDataDir}\n1700000000\n${port}\n${socketDir}\n`);

  const result = await clearStalePostgresSocket(socketDir, port, pgDataDir, livePostgresOptions());

  assert.equal(result.state, 'active');
  await fs.access(socketFile);
  await fs.access(lockFile);
});

test('force-kills a child that ignores SIGTERM after the grace period', async () => {
  const child = new EventEmitter();
  child.pid = 1234;
  child.exitCode = null;
  child.signalCode = null;
  const signals = [];
  child.kill = (signal) => {
    signals.push(signal);
    if (signal === 'SIGKILL') {
      child.signalCode = signal;
      child.emit('exit', null, signal);
    }
    return true;
  };

  await terminateChild(child, { graceMs: 20, killTimeoutMs: 100 });

  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
});

test('rejects unsupported native platforms before touching runtime assets', () => {
  assert.doesNotThrow(() => assertNativePlatform('linux', 'x64'));
  assert.throws(() => assertNativePlatform('win32', 'x64'), /Linux x86_64/);
  assert.throws(() => assertNativePlatform('linux', 'arm64'), /Linux x86_64/);
});

test('reuses a live PostgreSQL cluster instead of invoking pg_ctl start', async () => {
  const socketDir = path.join(dataDir, 'reuse-socket');
  const calls = [];
  const result = await startPostgres({
    dataDir,
    postgresDir: path.join(dataDir, 'runtime', 'postgres'),
    pgDataDir,
    pgSocketDir: socketDir,
    pgPort: 55432,
    mutate: false,
    inspectImpl: async () => ({ state: 'active', pid: 4242, port: 55555, socketDir }),
    clearSocketImpl: async () => {
      throw new Error('active cluster socket must not be cleared');
    },
    runImpl: async (command, args) => { calls.push({ command, args }); },
  });

  assert.equal(result.reused, true);
  assert.equal(result.pid, 4242);
  assert.equal(result.port, 55555);
  assert.equal(result.socketDir, socketDir);
  assert.equal(calls.length, 1);
  assert.match(calls[0].command, /pg_isready$/);
  assert.equal(calls[0].args.includes('start'), false);
});

test('shares one startup across concurrent callers', async () => {
  let starts = 0;
  const lifecycle = createLifecycle({
    start: async () => { starts++; return { started: true }; },
    cleanup: async () => {},
  });

  const [first, second] = await Promise.all([lifecycle.start(), lifecycle.start()]);

  assert.equal(starts, 1);
  assert.deepEqual(first, { started: true });
  assert.deepEqual(second, { started: true });
});

test('aborts startup and cleans up when stopped during startup', async () => {
  let cleanups = 0;
  const lifecycle = createLifecycle({
    start: (signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
    cleanup: async () => { cleanups++; },
  });

  const starting = lifecycle.start();
  const stopping = lifecycle.stop();
  await assert.rejects(starting, /shutting down/);
  await stopping;

  assert.ok(cleanups >= 1);
  assert.equal(lifecycle.state, 'stopped');
});

test('can start again after a clean stop', async () => {
  let starts = 0;
  const lifecycle = createLifecycle({
    start: async () => ++starts,
    cleanup: async () => {},
  });

  assert.equal(await lifecycle.start(), 1);
  await lifecycle.stop();
  assert.equal(await lifecycle.start(), 2);
});
