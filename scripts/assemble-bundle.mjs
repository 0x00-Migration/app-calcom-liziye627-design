import { createReadStream, createWriteStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(name);
  if (index === -1 || !args[index + 1]) throw new Error(`Missing ${name}`);
  return path.resolve(args[index + 1]);
};
const standalone = value('--standalone');
const staticDir = value('--static');
const publicDir = value('--public');
const prismaDir = value('--prisma');
const nodeBinary = value('--node');
const dbTemplate = value('--db-template');
const staging = path.join(root, '.bundle-staging');
const assets = path.join(root, 'assets');
const archive = path.join(assets, 'calcom-bundle.tar.gz');
const chunkSize = 50 * 1024 * 1024;

await fs.rm(staging, { recursive: true, force: true });
await fs.mkdir(staging, { recursive: true });
await fs.mkdir(assets, { recursive: true });
const withoutSourceMaps = (source) => !source.endsWith('.map');
await fs.cp(standalone, staging, { recursive: true, dereference: true, filter: withoutSourceMaps });
await fs.cp(staticDir, path.join(staging, 'apps', 'web', '.next', 'static'), { recursive: true, filter: withoutSourceMaps });
await fs.cp(publicDir, path.join(staging, 'apps', 'web', 'public'), { recursive: true, filter: withoutSourceMaps });
await fs.cp(prismaDir, path.join(staging, 'packages', 'prisma'), {
  recursive: true,
  filter: (source) => !source.split(path.sep).includes('node_modules'),
});
await fs.mkdir(path.join(staging, 'node', 'bin'), { recursive: true });
await fs.copyFile(nodeBinary, path.join(staging, 'node', 'bin', 'node'));
await fs.chmod(path.join(staging, 'node', 'bin', 'node'), 0o755);
await fs.cp(dbTemplate, path.join(staging, 'db-template'), { recursive: true, dereference: true });
await fs.copyFile(path.join(root, 'LICENSE'), path.join(staging, 'LICENSE'));

await fs.rm(archive, { force: true });
await tar.c({ cwd: staging, file: archive, gzip: true, portable: true }, ['.']);

const entries = (await fs.readdir(assets)).filter((name) => name.startsWith('calcom-bundle.tar.gz.part'));
await Promise.all(entries.map((name) => fs.rm(path.join(assets, name), { force: true })));
const stat = await fs.stat(archive);
let index = 0;
for (let offset = 0; offset < stat.size; offset += chunkSize) {
  const part = `${archive}.part${String(index++).padStart(3, '0')}`;
  await pipeline(
    createReadStream(archive, { start: offset, end: Math.min(offset + chunkSize, stat.size) - 1 }),
    createWriteStream(part),
  );
}
await fs.rm(archive, { force: true });
await fs.rm(staging, { recursive: true, force: true });
console.log(JSON.stringify({ chunks: index, bytes: stat.size, chunkSize }, null, 2));
