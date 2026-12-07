import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standalone = path.resolve(process.argv[2] ?? '');
const output = path.resolve(process.argv[3] ?? path.join(root, 'db-template'));
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'calcom-db-'));
const pg = path.join(work, 'postgres');
const data = path.join(work, 'data');
const port = 55439;

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

try {
  await fs.mkdir(pg, { recursive: true });
  await tar.x({ file: path.join(root, 'assets', 'postgres-bundle.tar.gz'), cwd: pg, strict: true });
  const bin = path.join(pg, 'native', 'bin');
  run(path.join(bin, 'initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '--no-locale', '-E', 'UTF8']);
  run(path.join(bin, 'pg_ctl'), ['-D', data, '-l', path.join(work, 'postgres.log'), '-o', `-p ${port} -h 127.0.0.1`, '-w', 'start']);
  const databaseUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
  const env = { ...process.env, DATABASE_URL: databaseUrl, DATABASE_DIRECT_URL: databaseUrl };
  const prisma = path.join(standalone, 'node_modules', 'prisma', 'build', 'index.js');
  const schema = path.join(standalone, 'packages', 'prisma', 'schema.prisma');
  run(process.execPath, [prisma, 'migrate', 'deploy', '--schema', schema], { cwd: standalone, env });
  const seed = path.join(standalone, 'scripts', 'seed-app-store.ts');
  if (await fs.access(seed).then(() => true, () => false)) {
    run(process.execPath, [path.join(standalone, 'node_modules', 'ts-node', 'dist', 'bin.js'), '--transpile-only', seed], { cwd: standalone, env });
  }
  run(path.join(bin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']);
  await fs.rm(output, { recursive: true, force: true });
  await fs.cp(data, output, { recursive: true, dereference: true });
  console.log(`Database template written to ${output}`);
} finally {
  const pidFile = path.join(data, 'postmaster.pid');
  if (await fs.access(pidFile).then(() => true, () => false)) {
    execFileSync(path.join(pg, 'native', 'bin', 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
  }
  await fs.rm(work, { recursive: true, force: true });
}
