"""Verify every displayed and downloadable response against the source attachment bytes."""
import argparse
import hashlib
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--complete-sources', action='store_true', help='Require every source carousel to have a recorded result.')
parser.add_argument('--base-url', default='http://127.0.0.1:4173', help='Address of the running Still server.')
options = parser.parse_args()
base = options.base_url.rstrip('/')
library = json.loads((root / 'catalog/library.json').read_text())
with urlopen(base + '/healthz', timeout=5) as response:
    assert json.load(response) == {'status': 'ok'}
with urlopen(base + '/api/library', timeout=5) as response:
    assert json.load(response) == library
    catalog_etag = response.getheader('ETag')

def expect_status(path, status, headers=None):
    try:
        with urlopen(Request(base + path, headers=headers or {}), timeout=5) as response:
            assert response.status == status, path
    except HTTPError as error:
        assert error.code == status, (path, error.code, status)
        error.close()

assert catalog_etag
expect_status('/api/library', 304, {'If-None-Match': catalog_etag})
expect_status('/wallpaper/missing-wallpaper-verification', 404)
expect_status('/download/missing-wallpaper-verification.jpg', 404)
by_id = {item['id']: item for item in library['wallpapers']}
assert len(by_id) == len(library['wallpapers']), 'Duplicate wallpaper ID'
assert len({item['sha256'] for item in by_id.values()}) == len(by_id), 'Duplicate original bytes'
seen = set()
assert len({pair['id'] for pair in library['screenPairs']}) == len(library['screenPairs']), 'Duplicate pair ID'
for pair in library['screenPairs']:
    for version in ('lock', 'home'):
        item = by_id[pair[version]]
        assert item['id'] not in seen, pair
        assert item['orientation'] == 'Portrait', pair
        actual_source = item['source'] if 'source' in pair else item['source'].split('/post/')[-1]
        assert actual_source == pair.get('reusedSources', {}).get(version, pair.get('source', pair['id'])), pair
        seen.add(item['id'])
collections = {group['id']: group for group in library['collections']}
assert all(asset in by_id for group in collections.values() for asset in group['assets'])
assert set(collections.get('lock-and-home', {'assets': []})['assets']) == seen
for path in ['/', '/saved', '/collections'] + [f'/collection/{group}' for group in collections]:
    expect_status(path, 200)
if options.complete_sources:
    audit = json.loads((root / 'catalog/audit.json').read_text())
    source_urls = json.loads((root / 'catalog/threads-sources.json').read_text())
    assert {row['url'] for row in audit['sources']} == set(source_urls)
    pending = [row['url'] for row in audit['sources'] if not row['status'].startswith('carousel reviewed')]
    assert not pending, pending
    print(f'All {len(source_urls)} cataloged Threads sources have a recorded carousel review')
for item in library['wallpapers']:
    file = root / 'intake' / f"{item['index']}.image"
    expected = file.read_bytes()
    assert len(expected) == item['bytes'], file
    assert hashlib.sha256(expected).hexdigest() == item['sha256'], file
    for route, disposition in [('originals', 'inline'), ('download', 'attachment')]:
        url = f"{base}/{route}/{item['filename']}"
        with urlopen(url, timeout=5) as response:
            assert response.getheader('Content-Type') == item['mime'], url
            assert response.getheader('Content-Disposition').startswith(disposition + ';'), url
            assert response.getheader('Content-Encoding') is None, url
            assert response.read() == expected, url
    expect_status('/wallpaper/' + item['id'], 200)
    if item.get('poster'):
        expect_status('/posters/' + item['poster'], 200)
for mime in {'image/jpeg', 'video/mp4'}:
    item = next(item for item in library['wallpapers'] if item['mime'] == mime)
    path = '/download/' + item['filename']
    with urlopen(Request(base + path, headers={'Range': 'bytes=0-31'}), timeout=5) as response:
        assert response.status == 206
        assert response.getheader('Content-Range') == f"bytes 0-31/{item['bytes']}"
        with (root / 'intake' / f"{item['index']}.image").open('rb') as original:
            assert response.read() == original.read(32)
    expect_status(path, 416, {'Range': f"bytes={item['bytes']}-"})
    with urlopen(Request(base + path, method='HEAD', headers={'Range': 'bytes=0-31'}), timeout=5) as response:
        assert response.status == 200 and int(response.getheader('Content-Length')) == item['bytes']
count = len(library['wallpapers'])
print(f'{count * 2} browser and download responses match {count} original attachments byte for byte')
print(f'{len(library["screenPairs"])} screen pairs have distinct portrait files and verified source IDs')
