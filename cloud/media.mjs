import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mediaOrigin } from './media-origin.mjs';
import { signMedia } from './signing.mjs';

const mode = process.argv[2];
if (!['--prepare', '--verify'].includes(mode)) throw new Error('Use --prepare or --verify.');
const intake = process.env.STILL_INTAKE || fileURLToPath(new URL('../intake/', import.meta.url));
const root = new URL('../media-assets/', import.meta.url);
const catalog = await readFile(new URL('../catalog/library.json', import.meta.url));
const library = JSON.parse(catalog);
const catalogPath = '/catalog/library.json';
const assets = library.wallpapers.flatMap(item => {
  const roles = [{ dir: 'originals', name: item.filename, type: item.mime,
    file: item.index + '.image', hash: item.sha256, bytes: item.bytes }];
  if (item.poster) {
    roles.push({ dir: 'posters', name: item.poster, type: 'image/jpeg', file: item.index + '.poster.jpg',
      hash: item.poster.match(/-([a-f0-9]{8})\.jpg$/)?.[1] });
  }
  return roles;
});
const checksum = data => createHash('sha256').update(data).digest('hex');
const keys = new Set(assets.map(asset => asset.dir + '/' + asset.name));
if (keys.size !== assets.length || assets.length > 20000) throw new Error('Invalid media bundle size or duplicate names.');

const origin = mode === '--verify' ? mediaOrigin() : null;

if (mode === '--prepare') {
  for (const dir of ['originals/', 'posters/', 'catalog/']) await mkdir(new URL(dir, root), { recursive: true });
  await writeFile(new URL('catalog/library.json', root), catalog);
} else {
  const token = await signMedia(process.env.STILL_MEDIA_SECRET, catalogPath, 'inline');
  const response = await fetch(new URL(catalogPath, origin), {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !Buffer.from(await response.arrayBuffer()).equals(catalog)) {
    throw new Error('Hosted catalog differs from the local catalog or could not be fetched.');
  }
}

let next = 0;
let count = 0;
let bytes = 0;
const workers = Array.from({ length: 8 }, async () => {
  while (next < assets.length) {
    const asset = assets[next++];
    if (!/^[a-z0-9.-]+$/.test(asset.name)) throw new Error('Invalid filename: ' + asset.name);
    const source = await readFile(join(intake, asset.file));
    const hash = checksum(source);
    if (!asset.hash || !hash.startsWith(asset.hash) ||
        (asset.bytes !== undefined && source.length !== asset.bytes) || source.length > 25 * 1024 * 1024) {
      throw new Error('Original differs from the catalog or exceeds the size limit: ' + asset.name);
    }
    const path = asset.dir + '/' + asset.name;
    if (mode === '--prepare') {
      await writeFile(new URL(path, root), source);
    } else {
      const url = new URL('/' + path, origin);
      url.searchParams.set('token', await signMedia(process.env.STILL_MEDIA_SECRET, url.pathname, 'inline'));
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!response.ok || response.headers.get('Content-Type')?.split(';')[0] !== asset.type) {
        await response.body?.cancel();
        throw new Error('Media response failed for ' + asset.name + ' (HTTP ' + response.status + ')');
      }
      const remote = Buffer.from(await response.arrayBuffer());
      if (!remote.equals(source)) throw new Error('Remote bytes differ for ' + asset.name);
    }
    bytes += source.length;
    count++;
    if (mode === '--verify' && count % 100 === 0) console.log('Verified ' + count + '/' + assets.length);
  }
});
await Promise.all(workers);
console.log((mode === '--prepare' ? 'Prepared ' : 'Verified ') + count + ' files (' + bytes + ' bytes).');
