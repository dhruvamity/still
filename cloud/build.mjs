import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { mediaOrigin } from './media-origin.mjs';
import { signMedia } from './signing.mjs';

async function loadCatalog() {
  if (!process.env.STILL_MEDIA_ORIGIN && !process.env.STILL_MEDIA_SECRET) {
    if (process.env.VERCEL) throw new Error('Configure STILL_MEDIA_ORIGIN and STILL_MEDIA_SECRET in Vercel.');
    return readFile(new URL('../catalog/library.json', import.meta.url), 'utf8');
  }
  const url = new URL('/catalog/library.json', mediaOrigin());
  const token = await signMedia(process.env.STILL_MEDIA_SECRET, url.pathname, 'inline');
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('Still catalog could not be loaded (HTTP ' + response.status + ').');
  return response.text();
}

const catalog = JSON.parse(await loadCatalog());
if (!Array.isArray(catalog.wallpapers) || !Array.isArray(catalog.collections)) {
  throw new Error('Still catalog has an invalid structure.');
}

const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all(['gallery.js', 'style.css'].map(name =>
  copyFile(new URL('../public/' + name, import.meta.url), new URL(name, output))));

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
await writeFile(new URL('./generated-page.mjs', import.meta.url), 'export default ' + JSON.stringify(html) + ';\n');
await writeFile(new URL('./generated-catalog.mjs', import.meta.url), 'export default ' + JSON.stringify(catalog) + ';\n');
