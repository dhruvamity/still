import { verifyMedia } from './signing.mjs';

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && start >= 0 && start <= end ? { start, end } : null;
}

export default {
  async fetch(request, env) {
    const deny = (status, reason) => new Response(request.method === 'HEAD' ? null : reason, {
      status,
      headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    });
    if (!['GET', 'HEAD'].includes(request.method)) return deny(405, 'Method not allowed');
    const url = new URL(request.url);
    const catalog = url.pathname === '/catalog/library.json';
    const match = /^\/(originals|posters)\/([a-z0-9.-]+)$/.exec(url.pathname);
    if (!catalog && !match) return deny(404, 'Artwork not found');
    const authorization = request.headers.get('Authorization');
    const token = catalog
      ? /^Bearer (\S+)$/.exec(authorization)?.[1]
      : url.searchParams.get('token');
    let disposition;
    try {
      disposition = await verifyMedia(env.STILL_MEDIA_SECRET, token, url.pathname);
    } catch {
      return deny(403, 'Private wallpaper');
    }

    const asset = await env.ASSETS.fetch(new Request('https://assets.local' + url.pathname, {
      method: request.method, headers: { 'Accept-Encoding': 'identity' },
    }));
    if (!asset.ok) return deny(asset.status, 'Artwork unavailable');
    const headers = new Headers(asset.headers);
    headers.set('Cache-Control', catalog ? 'private, no-store' : 'private, max-age=300');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (match && disposition === 'attachment') {
      headers.set('Content-Disposition', 'attachment; filename="' + match[2] + '"');
    }

    const rangeHeader = request.headers.get('Range');
    const ifRange = request.headers.get('If-Range');
    if (match?.[2].endsWith('.mp4')) {
      headers.set('Accept-Ranges', 'bytes');
      if (request.method === 'GET' && rangeHeader && (!ifRange || ifRange === headers.get('ETag'))) {
        const data = await asset.arrayBuffer();
        const range = byteRange(rangeHeader, data.byteLength);
        if (!range) {
          headers.set('Content-Range', 'bytes */' + data.byteLength);
          headers.set('Content-Length', '0');
          return new Response(null, { status: 416, headers });
        }
        headers.delete('Content-Encoding');
        headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + data.byteLength);
        headers.set('Content-Length', String(range.end - range.start + 1));
        return new Response(data.slice(range.start, range.end + 1), { status: 206, headers });
      }
    }
    return new Response(asset.body, { status: asset.status, headers });
  },
};
