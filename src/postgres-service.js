import { promises as fs } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

function hasCode(error, code) {
  return error instanceof Error && 'code' in error && error.code === code;
}

function samePath(left, right) {
  return path.resolve(left) === path.resolve(right);
}

export function parsePostmasterPid(raw) {
  const lines = raw.split(/\r?\n/);
  const pid = Number(lines[0]);
  const port = Number(lines[3]);
  return {
    pid: Number.isSafeInteger(pid) && pid > 0 ? pid : null,
    dataDir: lines[1] || null,
    startedAt: lines[2] || null,
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : null,
    socketDir: lines[4] || null,
    listenAddress: lines[5] || null,
  };
}

export function isPidAlive(pid, kill = process.kill.bind(process)) {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    if (hasCode(error, 'ESRCH')) return false;
    if (hasCode(error, 'EPERM')) return true;
    throw error;
  }
}

export async function isPostgresProcess(pid, dataDir, options = {}) {
  if ((options.platform ?? process.platform) !== 'linux') return null;
  const readCmdline = options.readCmdline ?? ((value) => fs.readFile(`/proc/${value}/cmdline`, 'utf8'));
  const readCwd = options.readCwd ?? ((value) => fs.readlink(`/proc/${value}/cwd`));
  try {
    const [cmdline, cwd] = await Promise.all([readCmdline(pid), readCwd(pid)]);
    const executable = path.posix.basename(cmdline.split('\0')[0]).split(':')[0];
    if (executable !== 'postgres') return false;
    const [realCwd, realDataDir] = await Promise.all([fs.realpath(cwd), fs.realpath(dataDir)]);
    return samePath(realCwd, realDataDir);
  } catch {
    return false;
  }
}

export async function inspectPostmasterPid(pidFile, dataDir, options = {}) {
  const fsImpl = options.fsImpl ?? fs;
  let raw;
  try {
    raw = await fsImpl.readFile(pidFile, 'utf8');
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return { state: 'missing' };
    throw error;
  }

  const info = parsePostmasterPid(raw);
  if (!info.pid) return { state: 'stale', reason: 'invalid-pid' };
  if (info.dataDir && !samePath(info.dataDir, dataDir)) {
    return { state: 'stale', reason: 'data-dir-mismatch' };
  }
  if (!isPidAlive(info.pid, options.kill)) {
    return { state: 'stale', reason: 'process-not-running', pid: info.pid };
  }

  const identity = await isPostgresProcess(info.pid, dataDir, options);
  if (identity === false) return { state: 'stale', reason: 'unrelated-process', pid: info.pid };
  if (identity === null && !info.dataDir) {
    return { state: 'stale', reason: 'unverified-process', pid: info.pid };
  }
  if (!info.port) return { state: 'invalid', reason: 'missing-port', pid: info.pid };

  return {
    state: 'active',
    pid: info.pid,
    dataDir: info.dataDir,
    port: info.port,
    socketDir: info.socketDir ? path.resolve(info.socketDir) : null,
    listenAddress: info.listenAddress,
  };
}

export async function clearStalePostmasterPid(pidFile, dataDir, options = {}) {
  const result = await inspectPostmasterPid(pidFile, dataDir, options);
  if (result.state === 'stale') await (options.fsImpl ?? fs).rm(pidFile, { force: true });
  return result;
}

export function probeSocket(socketFile, timeoutMs = 250) {
  return new Promise((resolve) => {
    const socket = net.createConnection(socketFile);
    let settled = false;
    const finish = (connected) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(connected);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

export async function clearStalePostgresSocket(socketDir, port, dataDir, options = {}) {
  const fsImpl = options.fsImpl ?? fs;
  const socketFile = path.join(socketDir, `.s.PGSQL.${port}`);
  const lockFile = `${socketFile}.lock`;
  let raw = '';
  try {
    raw = await fsImpl.readFile(lockFile, 'utf8');
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
  }

  const info = parsePostmasterPid(raw);
  if (info.pid && isPidAlive(info.pid, options.kill)) {
    const identity = await isPostgresProcess(info.pid, dataDir, options);
    const dataDirMatches = !info.dataDir || samePath(info.dataDir, dataDir);
    if (identity !== false && dataDirMatches) {
      return { state: 'active', pid: info.pid };
    }
  }

  const socketExists = await fsImpl.access(socketFile).then(() => true, () => false);
  if (socketExists) {
    const connect = options.probeSocket ?? probeSocket;
    if (await connect(socketFile)) return { state: 'active-unknown' };
  }

  await Promise.all([
    fsImpl.rm(lockFile, { force: true }),
    fsImpl.rm(socketFile, { force: true }),
  ]);
  return { state: 'stale' };
}

export function postgresEnvironment(postgresDir, env = process.env, platform = process.platform) {
  const result = { ...env };
  const libDir = path.join(postgresDir, 'native', 'lib');
  if (platform === 'linux') {
    result.LD_LIBRARY_PATH = [libDir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  } else if (platform === 'darwin') {
    result.DYLD_LIBRARY_PATH = [libDir, env.DYLD_LIBRARY_PATH].filter(Boolean).join(':');
  } else if (platform === 'win32') {
    result.PATH = [path.join(postgresDir, 'native', 'bin'), env.PATH].filter(Boolean).join(';');
  }
  return result;
}
