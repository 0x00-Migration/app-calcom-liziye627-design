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
import { beginPhase, endPhase, markReady } from './status.js';
import { appendLog } from './logs.js';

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
const pgSocketDir = path.join(dataDir, 'postgres-socket');
const secretsFile = path.join(dataDir, 'secrets.json');
const pgPort = 55432 + (process.pid % 1000);
const nextPort = 3100 + (process.pid % 1000);

let nextProcess = null;
let stopping = false;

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

async function extractBundle(prefix, destination) {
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
  if (await fs.readFile(marker, 'utf8').then((value) => value.trim() === fingerprint, () => false)) return;

  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });
  await pipeline(
    Readable.from(concatFiles(files)),
    zlib.createGunzip(),
    tar.x({ cwd: destination, strict: true }),
  );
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

async function waitForExit(child, timeoutMs = 10_000) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function startPostgres() {
  const binDir = path.join(postgresDir, 'native', 'bin');
  await fs.mkdir(pgSocketDir, { recursive: true });
  await run(path.join(binDir, 'pg_ctl'), [
    '-D', pgDataDir,
    '-l', path.join(dataDir, 'postgres.log'),
    '-o', `-p ${pgPort} -h 127.0.0.1 -k ${pgSocketDir}`,
    '-w',
    '-t', '30',
    'start',
  ], {
    env: {
      ...process.env,
      LD_LIBRARY_PATH: [path.join(postgresDir, 'native', 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
    },
  });
}

async function waitForNext() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${nextPort}/`, { redirect: 'manual' });
      if (response.status < 500) return;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Cal.diy server did not become ready within 60 seconds');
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

async function startNext(secrets) {
  await fs.access(path.join(calcomDir, 'node', 'bin', 'node'));
  await fs.access(path.join(calcomDir, 'apps', 'web', 'server.js'));
  let attempts = 0;
  const launch = () => {
    if (stopping) return;
    nextProcess = spawnNext(secrets);
    nextProcess.on('exit', (code, signal) => {
      if (stopping) return;
      if (attempts >= 3) {
        appendLog('nextjs', `exited (${code ?? signal}); automatic restart limit reached`);
        return;
      }
      const delay = [1500, 3000, 4500][attempts++];
      appendLog('nextjs', `exited (${code ?? signal}); restarting in ${delay}ms`);
      setTimeout(launch, delay);
    });
  };
  launch();
  await waitForNext();
}

export async function startRuntime() {
  if (stopping) throw new Error('Runtime is shutting down');
  await fs.mkdir(dataDir, { recursive: true });
  beginPhase('extract-calcom');
  await extractBundle('calcom-bundle', calcomDir);
  endPhase();
  beginPhase('extract-postgres');
  await extractBundle('postgres-bundle', postgresDir);
  endPhase();
  beginPhase('database-template');
  await copyDatabaseTemplate();
  endPhase();
  beginPhase('prepare-secrets');
  const secrets = await ensureSecrets();
  endPhase();
  beginPhase('postgres');
  await startPostgres();
  endPhase();
  beginPhase('nextjs');
  await startNext(secrets);
  endPhase();
  markReady();
  return { nextPort, pgPort, calcomDir, dataDir };
}

export async function stopRuntime() {
  if (stopping) return;
  stopping = true;
  if (nextProcess && nextProcess.exitCode === null) nextProcess.kill('SIGTERM');
  await waitForExit(nextProcess);
  const binDir = path.join(postgresDir, 'native', 'bin');
  if (await fs.access(path.join(pgDataDir, 'postmaster.pid')).then(() => true, () => false)) {
    await run(path.join(binDir, 'pg_ctl'), ['-D', pgDataDir, '-m', 'fast', '-w', 'stop']).catch((error) => {
      console.error('Failed to stop PostgreSQL cleanly', error);
    });
  }
}
