import { createHash } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';

const root = new URL('./', import.meta.url);
const read = async (name) => readFile(new URL(name, root));
const libraryPath = new URL('catalog/library.json', root);
let library;
async function currentLibrary() {
  const revision = await stat(libraryPath);
  if (library?.revision.ino === revision.ino && library.revision.mtimeMs === revision.mtimeMs) return library;
  const catalog = JSON.parse(await readFile(libraryPath, 'utf8'));
  const body = JSON.stringify({ ...catalog, archiveUrl: process.env.STILL_ARCHIVE_URL });
  const assets = new Map(catalog.wallpapers.map(item => [item.filename, item]));
  const wallpaperIds = new Set(catalog.wallpapers.map(item => item.id));
  if (assets.size !== catalog.wallpapers.length || wallpaperIds.size !== assets.size) {
    throw new Error('Wallpaper catalog contains duplicate IDs or file names');
  }
  library = {
    revision,
    body,
    etag: '"' + createHash('sha256').update(body).digest('hex') + '"',
    assets,
    wallpaperIds,
    collectionIds: new Set(catalog.collections.map(item => item.id)),
    categoryIds: new Set(catalog.wallpapers.map(item => item.category.toLowerCase().replaceAll(' & ', '-and-').replaceAll(' ', '-'))),
    posters: new Map(catalog.wallpapers.filter(item => item.poster).map(item => [item.poster, item])),
  };
  return library;
}
const resources = new Map([
  ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
  ['/gallery.js', ['public/gallery.js', 'text/javascript; charset=utf-8']],
]);
const routes = /^\/(?:$|saved\/?$|collections?(?:\/[a-z0-9-]+)?\/?$|category\/[a-z0-9-]+\/?$|wallpaper\/[a-z0-9-]+\/?$)/;
const notFound = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found — Still</title><link rel="stylesheet" href="/style.css"><main><h1>Page not found</h1><a href="/">Browse wallpapers</a></main></html>';

function send(response, type, body, head, status = 200) {
  response.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
  response.end(head ? undefined : body);
}

function matchesETag(header, etag) {
  return header?.split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === etag);
}

function mediaRange(header, size) {
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(first) && first >= 0 && first <= last ? { start: first, end: last } : null;
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('Cache-Control', 'no-cache');
  response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const head = request.method === 'HEAD';
  if (!head && request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/healthz') {
      await currentLibrary();
      response.setHeader('Cache-Control', 'no-store');
      send(response, 'application/json; charset=utf-8', '{"status":"ok"}', head);
      return;
    }
    if (pathname === '/api/library') {
      const { body, etag } = await currentLibrary();
      response.setHeader('ETag', etag);
      if (matchesETag(request.headers['if-none-match'], etag)) {
        response.writeHead(304).end();
        return;
      }
      send(response, 'application/json; charset=utf-8', body, head);
      return;
    }
    const posterRoute = pathname.match(/^\/posters\/([a-z0-9.-]+)$/);
    const poster = posterRoute && (await currentLibrary()).posters.get(posterRoute[1]);
    if (poster) {
      const body = await read('intake/' + poster.index + '.poster.jpg');
      response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      send(response, 'image/jpeg', body, head);
      return;
    }
    const assetRoute = pathname.match(/^\/(originals|download)\/([a-z0-9.-]+)$/);
    const asset = assetRoute && (await currentLibrary()).assets.get(assetRoute[2]);
    if (asset) {
      const file = await open(new URL('intake/' + asset.index + '.image', root));
      try {
        if ((await file.stat()).size !== asset.bytes) throw new Error(`Unexpected size for asset ${asset.index}`);
        response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
        response.setHeader('Content-Type', asset.mime);
        response.setHeader('Content-Length', asset.bytes);
        response.setHeader('ETag', '"' + asset.sha256 + '"');
        const mode = assetRoute[1] === 'download' ? 'attachment' : 'inline';
        response.setHeader('Content-Disposition', mode + '; filename="' + asset.filename + '"');
        const etag = response.getHeader('ETag');
        if (matchesETag(request.headers['if-none-match'], etag)) {
          response.writeHead(304).end();
          return;
        }
        let range;
        response.setHeader('Accept-Ranges', 'bytes');
        if (!head && request.headers.range && (!request.headers['if-range'] || request.headers['if-range'] === etag)) {
          range = mediaRange(request.headers.range, asset.bytes);
          if (!range) {
            response.setHeader('Content-Length', '0');
            response.writeHead(416, { 'Content-Range': 'bytes */' + asset.bytes }).end();
            return;
          }
          response.statusCode = 206;
          response.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${asset.bytes}`);
          response.setHeader('Content-Length', range.end - range.start + 1);
        }
        if (head) {
          response.end();
          return;
        }
        await pipeline(file.createReadStream({ ...range, autoClose: false }), response);
      } finally {
        await file.close();
      }
      return;
    }
    if (resources.has(pathname)) {
      const [name, mime] = resources.get(pathname);
      send(response, mime, await read(name), head);
      return;
    }
    if (routes.test(pathname)) {
      const [, section, id] = pathname.split('/');
      const catalog = await currentLibrary();
      const knownIds = section === 'wallpaper' ? catalog.wallpaperIds :
        section === 'category' ? catalog.categoryIds : catalog.collectionIds;
      if (!id || knownIds.has(id)) {
        send(response, 'text/html; charset=utf-8', await read('public/index.html'), head);
        return;
      }
    }
    send(response, 'text/html; charset=utf-8', notFound, head, 404);
  } catch (error) {
    if (error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
    console.error('Still request failed:', error.message);
    if (response.headersSent) response.destroy();
    else {
      for (const name of ['Content-Length', 'Content-Type', 'Content-Disposition', 'Content-Range', 'ETag']) response.removeHeader(name);
      response.setHeader('Cache-Control', 'no-store');
      send(response, 'text/plain; charset=utf-8', 'Still could not serve this request.', head, 500);
    }
  }
});

const port = Number(process.env.STILL_PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('STILL_PORT must be between 1 and 65535');
await currentLibrary();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
server.listen(port, '127.0.0.1', () => console.log('Still is running at http://127.0.0.1:' + port));
