export function mediaOrigin() {
  const url = new URL(process.env.STILL_MEDIA_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Still requires a bare HTTPS media origin.');
  }
  return url.origin;
}
