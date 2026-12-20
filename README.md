# Still

A password-protected wallpaper gallery. The gallery loads rows as you scroll and downloads the original media files in their source formats.

For local browsing, put a private copy of the catalog at `catalog/library.json` and the matching media files in `intake/`. Run `node server.mjs` and open <http://127.0.0.1:4173>. The server binds to the local machine. Live wallpapers have a separate still poster for browsing and play on demand in the viewer.

Use `GET /healthz` to check that the server can load the catalog. Run `python3 catalog/verify.py` against the running site to verify all original and download responses, catalog links, and lock/home pairs. The catalog is reloaded when an import replaces `catalog/library.json`. Use `STILL_PORT` to set a different loopback port and pass the corresponding `--base-url` to the verifier.

Git ignores the originals, the catalog data, and local environment files. Back up the private catalog and originals when moving the gallery to another machine.

Discover opens in Phone view. Desktop switches the gallery and collections to landscape originals. The Lock & Home collection includes source-confirmed companions on a single card with manual and automatic horizontal switching. The viewer has a separate original download for each version. Carousel playback can be paused and follows the browser's reduced-motion preference.

- `catalog/artwork.tsv` holds editorial titles, categories and search tags.
- `catalog/notion-attachments.json` lists the Notion attachments.
- `catalog/threads-attachments.json` lists supplemental files collected through ThreadsDL or the native Threads photo viewer.
- `catalog/local-attachments.json` lists standalone wallpapers imported from the local Downloads folder with their original source links.
- `catalog/live-attachments.json` lists original motion files. Their `.poster.jpg` companions in `intake/` are still preview frames.
- `catalog/audit.json` records the attachment results and source-post coverage.
- `catalog/notion-sync.md` lists Notion sources whose originals were unavailable and records the creator links checked during the full sync.
- `catalog/screen-pairs.json` records the original file indexes, source post, and evidence for each confirmed screen pair.
- `python3 catalog/import-reviewed.py BATCH REVIEW` imports browser-exported slides after visual review. The batch lists the Threads post, export directory ID, and file names in slide order. The review lists the selected slides, editorial metadata, and any exclusions.
- `python3 catalog/import-notion.py` rebuilds the catalog from local originals and requires Pillow.
- `python3 catalog/verify.py --complete-sources` additionally requires a verified carousel review for every Threads source. Unavailable posts are recorded in the sync report.

Source files are the original Notion attachments or the full-size files available through ThreadsDL or the native Threads photo viewer. Threads may have processed files before collection.

## Private hosting without payment details

Vercel serves the password-protected gallery. A Cloudflare Workers Free deployment stores the private catalog and media as static assets. The Worker checks a short-lived, path-specific token before serving either. Vercel fetches the catalog during the build and packages it inside the password-protected server function. The browser fetches the untouched media directly from Cloudflare.

To update the private Worker, run `npm ci` and `npm run media:prepare` with the local catalog and `intake/` archive in place. The command accepts `STILL_INTAKE` for a different archive path. Deploy the staged files with Wrangler and configure `STILL_MEDIA_SECRET` as a Worker secret.

Connect the GitHub repo to Vercel and choose `main` as the production branch. Use Node.js 24.x. The build command and output directory are configured in `vercel.json`. In Vercel's environment settings, add the following values for Production and any applicable Preview deployments.

- `STILL_MEDIA_ORIGIN` is the Worker's HTTPS origin.
- `STILL_MEDIA_SECRET` is the signing secret shared with the Worker.
- `STILL_PASSWORD` is the gallery password and must be at least 24 characters. Sign in with the username `still`.
- `STILL_ARCHIVE_URL` optionally adds a link to the private Notion archive inside the signed-in gallery. The local gallery accepts the same variable.

After publishing catalog changes to the Worker, redeploy Vercel to pick up the new catalog. Run `npm run media:verify` with the media origin and signing secret to compare the hosted catalog and media to the local files.
