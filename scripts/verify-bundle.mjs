import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as tar from 'tar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = path.join(root, 'assets');
const maxPart = 50 * 1024 * 1024;

async function* concat(files) {
  for (const file of files) {
    for await (const chunk of createReadStream(file)) yield chunk;
  }
}

async function inspect(prefix, required, allowedMapPrefixes = []) {
  const entries = (await fs.readdir(assets)).filter((name) => name.startsWith(`${prefix}.tar.gz.part`)).sort();
  const single = `${prefix}.tar.gz`;
  const files = entries.length
    ? entries.map((name) => path.join(assets, name))
    : (await fs.readdir(assets)).includes(single)
      ? [path.join(assets, single)]
      : [];
  assert.ok(files.length, `missing ${prefix} bundle`);
  if (entries.length) {
    for (const entry of entries) {
      const stat = await fs.stat(path.join(assets, entry));
      assert.ok(stat.size <= maxPart, `${entry} exceeds 50 MB`);
    }
  }
  const paths = [];
  const maps = [];
  await pipeline(
    Readable.from(concat(files)),
    zlib.createGunzip(),
    tar.t({ strict: true, onentry: (entry) => {
      paths.push(entry.path.replace(/^\.\//, ''));
      if (entry.path.endsWith('.map')) maps.push(entry.path.replace(/^\.\//, ''));
    } }),
  );
  for (const requiredPath of required) assert.ok(paths.includes(requiredPath), `${prefix} missing ${requiredPath}`);
  for (const map of maps) assert.ok(allowedMapPrefixes.some((prefix) => map.startsWith(prefix)), `${prefix} unexpected source map ${map}`);
  console.log(`${prefix}: ${files.length} file(s), ${paths.length} entries, ${maps.length} map(s)`);
}

await inspect('calcom-bundle', ['apps/web/server.js', 'node/bin/node', 'db-template/PG_VERSION'], ['db-template/']);
await inspect('postgres-bundle', ['native/bin/postgres'], ['native/']);
console.log('bundle verification passed');
