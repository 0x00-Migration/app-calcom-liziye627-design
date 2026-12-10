import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as tar from 'tar';
import { beginPhase, endPhase, markNotReady, markReady } from './status.js';
import { appendLog } from './logs.js';
import { createLifecycle } from './lifecycle.js';
import {
  clearStalePostmasterPid as clearPostmasterPidFile,
  clearStalePostgresSocket as clearPostgresSocketFiles,
  inspectPostmasterPid,
  isPidAlive,
  postgresEnvironment,
} from './postgres-service.js';

export { inspectPostmasterPid } from './postgres-service.js';
export { createLifecycle };

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = [
  path.join(moduleDir, 'assets'),
  path.join(moduleDir, '..', 'assets'),
  path.join(moduleDir, '..', 'backend', 'assets'),
].find((candidate) => existsSync(candidate)) ?? path.join(moduleDir, 'assets');
const dataDir = process.env.ACDE_APP_DATA || path.join(os.homedir(), '.local', 'share', 'acde', 'apps', 'calcom');
const runtimeDir = path.join(dataDir, 'runtime');
const calcomDir = path.join(runtimeDir, 'calcom');
const postgresDir = path.join(runtimeDir, 'postgres');
const pgDataDir = path.join(dataDir, 'postgres-data');
let pgSocketDir = path.join(dataDir, 'postgres-socket');
const secretsFile = path.join(dataDir, 'secrets.json');
let pgPort = 55432 + (process.pid % 1000);
const nextPort = 3100 + (process.pid % 1000);

export function assertNativePlatform(platform = process.platform, arch = process.arch) {
  if (platform !== 'linux' || arch !== 'x64') {
    throw new Error(`Bundled Cal.diy runtime requires Linux x86_64 (detected ${platform} ${arch})`);
  }
}

let nextProcess = null;
let nextReady = false;
let nextRestartTimer = null;
let nextRestartAttempts = 0;
let activeSecrets = null;
let postgresPid = null;
let postgresManaged = false;
let lifecycleError = null;

async function* concatFiles(files) {
  for (const file of files) {
    for await (const chunk of createReadStream(file)) yield chunk;
  }
}

async function bundleFingerprint(files) {
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    const stat = await fs.stat(file);
    hash.update(path.basename(file));
    hash.update(String(stat.size));
    hash.update(String(stat.mtimeMs));
  }
  return hash.digest('hex');
}

async function extractBundle(prefix, destination, signal) {
  signal?.throwIfAborted();
  const marker = path.join(destination, '.extracted');
  const entries = await fs.readdir(assetsDir);
  const parts = entries.filter((name) => name.startsWith(`${prefix}.tar.gz.part`)).sort();
  const single = `${prefix}.tar.gz`;
  const files = parts.length > 0
    ? parts.map((name) => path.join(assetsDir, name))
    : entries.includes(single)
      ? [path.join(assetsDir, single)]
      : [];
  if (files.length === 0) throw new Error(`Missing bundled asset: ${prefix}`);
  const fingerprint = await bundleFingerprint(files);
  if (await fs.readFile(marker, 'utf8').then((value) => value.trim() === fingerprint, () => false)) {
    signal?.throwIfAborted();
    return;
  }

  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });
  await pipeline(
    Readable.from(concatFiles(files)),
    zlib.createGunzip(),
    tar.x({ cwd: destination, strict: true }),
    { signal },
  );
  signal?.throwIfAborted();
  await fs.writeFile(marker, `${fingerprint}\n`);
}

async function ensureSecrets() {
  try {
    return JSON.parse(await fs.readFile(secretsFile, 'utf8'));
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
  }
  const secrets = {
    nextauthSecret: crypto.randomBytes(32).toString('base64'),
    encryptionKey: crypto.randomBytes(24).toString('base64'),
  };
  await fs.writeFile(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

async function copyDatabaseTemplate() {
  const versionFile = path.join(pgDataDir, 'PG_VERSION');
  if (await fs.access(versionFile).then(() => true, () => false)) return;
  const template = path.join(calcomDir, 'db-template');
  await fs.access(template);
  await fs.cp(template, pgDataDir, { recursive: true, dereference: true });
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    child.stdout?.on('data', (chunk) => { appendLog(command, chunk); process.stdout.write(chunk); });
    child.stderr?.on('data', (chunk) => { appendLog(command, chunk); process.stderr.write(chunk); });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code ?? signal}`));
    });
  });
}

export async function waitForExit(child, timeoutMs = 10_000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export async function terminateChild(child, options = {}) {
  const graceMs = options.graceMs ?? 10_000;
  const killTimeoutMs = options.killTimeoutMs ?? 5_000;
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  await waitForExit(child, graceMs);
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGKILL');
  await waitForExit(child, killTimeoutMs);
  if (child.exitCode !== null || child.signalCode !== null) return;
  throw new Error(`Child process ${child.pid} did not exit after SIGKILL`);
}

export function clearStalePostmasterPid(pidFile = path.join(pgDataDir, 'postmaster.pid'), dataDir = pgDataDir, options = {}) {
  return clearPostmasterPidFile(pidFile, dataDir, options);
}

export function clearStalePostgresSocket(socketDir = pgSocketDir, port = pgPort, dataDir = pgDataDir, options = {}) {
  return clearPostgresSocketFiles(socketDir, port, dataDir, options);
}

export async function startPostgres(options = {}) {
  const appData = options.dataDir ?? dataDir;
  const pgRoot = options.postgresDir ?? postgresDir;
  const data = options.pgDataDir ?? pgDataDir;
  const socketDir = options.pgSocketDir ?? pgSocketDir;
  const selectedPort = options.pgPort ?? pgPort;
  const binDir = path.join(pgRoot, 'native', 'bin');
  const pidFile = path.join(data, 'postmaster.pid');
  const runImpl = options.runImpl ?? run;
  const inspectImpl = options.inspectImpl ?? inspectPostmasterPid;
  const clearSocketImpl = options.clearSocketImpl ?? clearStalePostgresSocket;
  const env = options.env ?? postgresEnvironment(pgRoot);

  const existing = await inspectImpl(pidFile, data, options.inspectOptions);
  if (existing.state === 'stale') await fs.rm(pidFile, { force: true });
  if (existing.state === 'invalid') {
    throw new Error(`Live PostgreSQL lock file is incomplete: ${existing.reason}`);
  }

  let service;
  if (existing.state === 'active') {
    service = { ...existing, socketDir: existing.socketDir || socketDir, reused: true };
    if (options.mutate !== false) {
      pgPort = service.port;
      pgSocketDir = service.socketDir;
      postgresPid = service.pid;
      postgresManaged = true;
    }
    await runImpl(path.join(binDir, 'pg_isready'), [
      '-h', '127.0.0.1',
      '-p', String(service.port),
      '-q',
    ], { env, signal: options.signal });
  } else {
    await fs.mkdir(socketDir, { recursive: true });
    const socketState = await clearSocketImpl(socketDir, selectedPort, data, options.socketOptions);
    if (socketState.state === 'active' || socketState.state === 'active-unknown') {
      throw new Error(`PostgreSQL socket is still active at ${socketDir}:${selectedPort}`);
    }
    if (options.mutate !== false) postgresManaged = true;
    await runImpl(path.join(binDir, 'pg_ctl'), [
      '-D', data,
      '-l', path.join(appData, 'postgres.log'),
      '-o', `-p ${selectedPort} -h 127.0.0.1 -k ${socketDir}`,
      '-w',
      '-t', '30',
      'start',
    ], { env, signal: options.signal });
    const started = await inspectImpl(pidFile, data, options.inspectOptions);
    if (started.state !== 'active') {
      throw new Error(`PostgreSQL started without a valid postmaster.pid (${started.state})`);
    }
    service = { ...started, socketDir: started.socketDir || socketDir, reused: false };
  }

  if (options.mutate !== false) {
    pgPort = service.port;
    pgSocketDir = service.socketDir;
    postgresPid = service.pid;
    postgresManaged = true;
  }
  return service;
}

function abortableDelay(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(signal.reason instanceof Error ? signal.reason : new Error('Operation aborted'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function nextExitError(child, code, signal) {
  return new Error(`Next.js exited before becoming ready (${code ?? signal ?? 'unknown'})`);
}

export async function waitForNext(child = nextProcess, port = nextPort, options = {}) {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const intervalMs = options.intervalMs ?? 500;
  const requestTimeoutMs = options.requestTimeoutMs ?? 2_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal;
  const deadline = Date.now() + timeoutMs;
  let childError = null;
  const onError = (error) => { childError = error; };
  const onExit = (code, exitSignal) => { childError = nextExitError(child, code, exitSignal); };
  child?.once('error', onError);
  child?.once('exit', onExit);

  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Startup aborted');
      if (childError) throw childError;
      if (child && (child.exitCode !== null || child.signalCode !== null)) {
        throw nextExitError(child, child.exitCode, child.signalCode);
      }

      const controller = new AbortController();
      const onAbort = () => controller.abort(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      const requestTimer = setTimeout(() => controller.abort(new Error('Readiness request timed out')), requestTimeoutMs);
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}/api/auth/csrf`, {
          redirect: 'manual',
          headers: { host: 'acde.local' },
          signal: controller.signal,
        });
        if (response.status === 200 && (response.headers.get('content-type') || '').includes('application/json')) {
          const body = await response.json().catch(() => null);
          if (!childError && typeof body?.csrfToken === 'string' && body.csrfToken.length > 0) return;
        } else {
          await response.body?.cancel().catch(() => {});
        }
      } catch (error) {
        if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Startup aborted');
        if (childError) throw childError;
        if (!(error instanceof Error)) throw error;
      } finally {
        clearTimeout(requestTimer);
        signal?.removeEventListener('abort', onAbort);
      }

      await abortableDelay(Math.min(intervalMs, Math.max(0, deadline - Date.now())), signal);
    }
    if (childError) throw childError;
    const duration = timeoutMs === 60_000 ? '60 seconds' : `${timeoutMs}ms`;
    throw new Error(`Cal.diy server did not become ready within ${duration}`);
  } finally {
    child?.removeListener('error', onError);
    child?.removeListener('exit', onExit);
  }
}

function spawnNext(secrets) {
  const node = path.join(calcomDir, 'node', 'bin', 'node');
  const server = path.join(calcomDir, 'apps', 'web', 'server.js');
  const databaseUrl = `postgresql://postgres@127.0.0.1:${pgPort}/postgres`;
  const child = spawn(node, [server], {
    cwd: calcomDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(nextPort),
      HOSTNAME: '127.0.0.1',
      DATABASE_URL: databaseUrl,
      DATABASE_DIRECT_URL: databaseUrl,
      NEXTAUTH_SECRET: secrets.nextauthSecret,
      CALENDSO_ENCRYPTION_KEY: secrets.encryptionKey,
      NEXT_PUBLIC_WEBAPP_URL: 'http://acde.local',
      NEXT_PUBLIC_WEBSITE_URL: 'http://acde.local',
      NEXTAUTH_URL: 'http://acde.local/api/auth',
      ALLOWED_HOSTNAMES: '"acde.local","localhost","127.0.0.1"',
      CALCOM_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => { appendLog('nextjs', chunk); process.stdout.write(chunk); });
  child.stderr?.on('data', (chunk) => { appendLog('nextjs', chunk); process.stderr.write(chunk); });
  return child;
}

function setNextReady(ready, error) {
  const wasReady = nextReady;
  nextReady = ready;
  if (ready) {
    lifecycleError = null;
    markReady();
  } else {
    if (wasReady) markNotReady();
    if (error) lifecycleError = error;
  }
}

function clearNextRestartTimer() {
  if (!nextRestartTimer) return;
  clearTimeout(nextRestartTimer);
  nextRestartTimer = null;
}

function handleNextExit(child, detail) {
  if (nextProcess !== child) return;
  nextProcess = null;
  const message = detail instanceof Error ? detail.message : `Next.js ${detail}`;
  setNextReady(false, message);
  appendLog('nextjs', message);
  if (lifecycle.state !== 'running') return;
  if (nextRestartAttempts >= 3) {
    appendLog('nextjs', 'automatic restart limit reached');
    return;
  }
  const delay = [1500, 3000, 4500][nextRestartAttempts++];
  appendLog('nextjs', `restarting in ${delay}ms`);
  nextRestartTimer = setTimeout(() => {
    nextRestartTimer = null;
    if (lifecycle.state !== 'running' || !activeSecrets) return;
    launchNext(activeSecrets).ready.catch((error) => {
      lifecycleError = error instanceof Error ? error.message : String(error);
      appendLog('nextjs', lifecycleError);
    });
  }, delay);
}

function launchNext(secrets, signal) {
  const child = spawnNext(secrets);
  nextProcess = child;
  setNextReady(false);
  let spawnError = null;
  child.once('error', (error) => {
    spawnError = error;
    appendLog('nextjs', error instanceof Error ? error.message : String(error));
  });
  child.once('exit', (code, exitSignal) => {
    handleNextExit(child, spawnError ?? `exited (${code ?? exitSignal})`);
  });

  const ready = waitForNext(child, nextPort, { signal }).then(() => {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw nextExitError(child, child.exitCode, child.signalCode);
    }
    if (lifecycle.state === 'stopping') throw new Error('Runtime is shutting down');
    nextRestartAttempts = 0;
    setNextReady(true);
  }).catch(async (error) => {
    if (lifecycle.state === 'stopping') throw error;
    const message = error instanceof Error ? error.message : String(error);
    lifecycleError = message;
    setNextReady(false, message);
    appendLog('nextjs', message);
    try {
      if (child.pid && child.exitCode === null && child.signalCode === null) await terminateChild(child);
    } finally {
      if (nextProcess === child) handleNextExit(child, message);
    }
    throw error;
  });
  return { child, ready };
}

async function startNext(secrets, signal) {
  activeSecrets = secrets;
  await fs.access(path.join(calcomDir, 'node', 'bin', 'node'));
  await fs.access(path.join(calcomDir, 'apps', 'web', 'server.js'));
  const { ready } = launchNext(secrets, signal);
  await ready;
}

async function startRuntimeInternal(signal) {
  assertNativePlatform();
  signal.throwIfAborted();
  clearNextRestartTimer();
  nextRestartAttempts = 0;
  setNextReady(false);
  await fs.mkdir(dataDir, { recursive: true });

  beginPhase('extract-calcom');
  await extractBundle('calcom-bundle', calcomDir, signal);
  signal.throwIfAborted();
  endPhase();
  beginPhase('extract-postgres');
  await extractBundle('postgres-bundle', postgresDir, signal);
  signal.throwIfAborted();
  endPhase();
  beginPhase('database-template');
  await copyDatabaseTemplate();
  signal.throwIfAborted();
  endPhase();
  beginPhase('prepare-secrets');
  const secrets = await ensureSecrets();
  activeSecrets = secrets;
  signal.throwIfAborted();
  endPhase();
  beginPhase('postgres');
  await startPostgres({ signal });
  signal.throwIfAborted();
  endPhase();
  beginPhase('nextjs');
  await startNext(secrets, signal);
  signal.throwIfAborted();
  endPhase();
  markReady();
  return { nextPort, pgPort, calcomDir, dataDir };
}

async function cleanupServices() {
  clearNextRestartTimer();
  const child = nextProcess;
  nextProcess = null;
  let firstError = null;
  if (child) {
    try {
      await terminateChild(child);
    } catch (error) {
      firstError = error;
      appendLog('nextjs', error instanceof Error ? error.message : String(error));
    }
  }
  setNextReady(false);
  markNotReady();

  if (postgresManaged) {
    const pidFile = path.join(pgDataDir, 'postmaster.pid');
    try {
      const current = await inspectPostmasterPid(pidFile, pgDataDir);
      if (current.state === 'active' && current.pid === postgresPid) {
        await run(path.join(postgresDir, 'native', 'bin', 'pg_ctl'), [
          '-D', pgDataDir,
          '-m', 'fast',
          '-w',
          '-t', '30',
          'stop',
        ], { env: postgresEnvironment(postgresDir) });
      } else if (current.state === 'stale') {
        await fs.rm(pidFile, { force: true });
      } else if (current.state === 'active') {
        throw new Error(`Refusing to stop PostgreSQL PID ${current.pid}; expected ${postgresPid}`);
      }

      const after = await inspectPostmasterPid(pidFile, pgDataDir);
      if (after.state === 'stale') await fs.rm(pidFile, { force: true });
      if (after.state === 'missing') await clearStalePostgresSocket(pgSocketDir, pgPort, pgDataDir);
    } catch (error) {
      firstError ??= error;
      appendLog('postgres', error instanceof Error ? error.message : String(error));
    } finally {
      postgresManaged = false;
      postgresPid = null;
    }
  }

  activeSecrets = null;
  nextRestartAttempts = 0;
  if (firstError) throw firstError;
}

const lifecycle = createLifecycle({
  start: startRuntimeInternal,
  cleanup: cleanupServices,
});

export function startRuntime() {
  return lifecycle.start();
}

export function stopRuntime() {
  return lifecycle.stop();
}

export function isRuntimeReady() {
  if (!lifecycle.isReady() || !nextReady || !postgresManaged) return false;
  if (!nextProcess || nextProcess.exitCode !== null || nextProcess.signalCode !== null) return false;
  try {
    if (postgresPid && !isPidAlive(postgresPid)) {
      setNextReady(false, 'PostgreSQL process exited');
      return false;
    }
  } catch (error) {
    setNextReady(false, error instanceof Error ? error.message : String(error));
    return false;
  }
  return true;
}

export function getRuntimeError() {
  return lifecycleError || lifecycle.error;
}
