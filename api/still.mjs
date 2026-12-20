import { createHash, timingSafeEqual } from 'node:crypto';
import library from '../cloud/generated-catalog.mjs';
import page from '../cloud/generated-page.mjs';
import { mediaOrigin } from '../cloud/media-origin.mjs';
import { signMedia } from '../cloud/signing.mjs';

const digest = value => createHash('sha256').update(value).digest();
const slug = value => value.toLowerCase().replaceAll(' & ', '-and-').replaceAll(' ', '-');
const { wallpapers, collections } = library;
const catalogBody = JSON.stringify({ ...library, archiveUrl: process.env.STILL_ARCHIVE_URL });
const originals = new Set(wallpapers.map(item => item.filename));
const posters = new Set(wallpapers.flatMap(item => item.poster ? [item.poster] : []));
const routes = new Map([
  ['wallpaper', new Set(wallpapers.map(item => item.id))],
  ['collection', new Set(collections.map(item => item.id))],
  ['category', new Set(wallpapers.map(item => slug(item.category)))],
]);

function send(req, res, status, type, body) {
  res.setHeader('Content-Type', type);
  res.status(status).end(req.method === 'HEAD' ? undefined : body);
}

export default async function handler(req, res) {
  const plain = 'text/plain; charset=utf-8';
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return send(req, res, 405, plain, 'Method not allowed');
  }

  const password = process.env.STILL_PASSWORD;
  if (!password || password.length < 24) {
    return send(req, res, 503, plain, 'Still is awaiting access configuration.');
  }

  const authorization = req.headers.authorization;
  const expected = 'Basic ' + Buffer.from('still:' + password).toString('base64');
  if (typeof authorization !== 'string' || !timingSafeEqual(digest(authorization), digest(expected))) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Still", charset="UTF-8"');
    return send(req, res, 401, plain, 'Sign in to Still using the username still.');
  }

  try {
    const { view, file } = req.query;
    if (view === 'library') {
      return send(req, res, 200, 'application/json; charset=utf-8', catalogBody);
    }

    if (view === 'page' || routes.get(view)?.has(file)) {
      const origin = mediaOrigin();
      res.setHeader('Content-Security-Policy',
        "default-src 'self'; img-src 'self' " + origin +
        "; media-src 'self' " + origin + "; frame-ancestors 'none'; base-uri 'none'");
      return send(req, res, 200, 'text/html; charset=utf-8', page);
    }

    const isPoster = view === 'poster';
    const allowedFile = isPoster ? posters.has(file) :
      ['original', 'download'].includes(view) && originals.has(file);
    if (!allowedFile || !/^[a-z0-9.-]+$/.test(file)) {
      return send(req, res, 404, plain, 'Wallpaper not found');
    }

    const path = (isPoster ? '/posters/' : '/originals/') + file;
    const signedUrl = new URL(path, mediaOrigin());
    const token = await signMedia(process.env.STILL_MEDIA_SECRET, path,
      view === 'download' ? 'attachment' : 'inline');
    signedUrl.searchParams.set('token', token);
    res.setHeader('Location', signedUrl.href);
    return res.status(307).end();
  } catch (error) {
    console.error('Still cloud request failed:', error.name);
    return send(req, res, 503, plain, 'Still could not serve this request.');
  }
}
