"""Build the gallery catalog from the untouched Notion attachment bytes."""
import hashlib
import json
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1]
catalog = root / 'catalog'
intake = root / 'intake'
rows = json.loads((catalog / 'notion-attachments.json').read_text())
extra_attachments = catalog / 'threads-attachments.json'
if extra_attachments.exists():
    rows.extend(json.loads(extra_attachments.read_text()))
local_attachments = catalog / 'local-attachments.json'
if local_attachments.exists():
    rows.extend(json.loads(local_attachments.read_text()))
live_attachments = catalog / 'live-attachments.json'
if live_attachments.exists():
    rows.extend(json.loads(live_attachments.read_text()))
threads = json.loads((catalog / 'threads-sources.json').read_text())
formats = {'JPEG': ('jpg', 'image/jpeg'), 'WEBP': ('webp', 'image/webp'), 'PNG': ('png', 'image/png')}
editorial = {}
for line in (catalog / 'artwork.tsv').read_text().splitlines():
    index, title, category, tags = line.split('\t')
    editorial[int(index)] = (title, category, tags.split(', '))

groups = {
    'After Dark': [19, 34, 36, 22, 27, 11, 45, 48],
    'Quiet Places': [5, 54, 3, 24, 34, 46, 21, 47],
    'Street Machines': [4, 6, 7, 8, 35, 36],
    'In Another Universe': [13, 9, 32, 19, 31, 20, 44, 49],
    'Full Throttle': [25, 26, 27, 6, 14, 15],
    'Ink & Paper': [10, 15, 39, 40, 50, 51],
}
first = [9, 83, 4, 5, 13, 3, 155, 25, 34, 29, 24, 36, 44, 46]

def digest(data):
    return hashlib.sha256(data).hexdigest()

assets = []
audit = []
known = {}
for entry in rows:
    index = entry['index']
    raw = intake / f'{index}.image'
    if not raw.is_file():
        audit.append({**entry, 'status': 'attachment missing locally'})
        continue
    payload = raw.read_bytes()
    checksum = digest(payload)
    if checksum in known:
        audit.append({**entry, 'status': 'exact duplicate', 'sameAs': known[checksum]})
        continue
    title, category, tags = editorial[index]
    poster = {}
    if entry.get('media') == 'video':
        width, height = entry['width'], entry['height']
        if payload[4:8] != b'ftyp':
            raise ValueError(f'Invalid MP4 attachment {index}')
        ext, mime = 'mp4', 'video/mp4'
        preview = intake / f'{index}.poster.jpg'
        preview_bytes = preview.read_bytes()
        with Image.open(preview) as image:
            if image.size != (width, height) or image.format != 'JPEG':
                raise ValueError(f'Invalid live wallpaper poster {index}')
            image.verify()
        poster['poster'] = f'{entry["name"].removesuffix(".mp4")}-{digest(preview_bytes)[:8]}.jpg'
    else:
        with Image.open(raw) as image:
            ext, mime = formats[image.format]
            width, height = image.size
            image.verify()
    slug = entry['name'].rsplit('.', 1)[0].removesuffix('-wallpaper')
    filename = f'{slug}-{checksum[:8]}.{ext}'
    item = {
        'id': slug, 'filename': filename, 'sha256': checksum, 'title': title,
        'category': category, 'tags': tags, 'source': entry['source'],
        'width': width, 'height': height, 'bytes': len(payload), 'mime': mime,
        'format': 'JPEG' if ext == 'jpg' else ext.upper(),
        'orientation': 'Square' if width == height else ('Portrait' if width < height else 'Landscape'),
        'index': index,
        **poster,
    }
    if entry.get('credit'):
        item['credit'] = entry['credit']
    assets.append(item)
    known[checksum] = index
    audit.append({**entry, 'status': 'imported', 'asset': slug, 'sha256': checksum})

assets.sort(key=lambda asset: first.index(asset['index']) if asset['index'] in first else len(first) + asset['index'])
by_index = {asset['index']: asset['id'] for asset in assets}
assets_by_index = {asset['index']: asset for asset in assets}
pair_path = catalog / 'screen-pairs.json'
pair_rows = json.loads(pair_path.read_text()) if pair_path.exists() else []
screen_pairs = []
paired_indexes = set()
for pair in pair_rows:
    lock, home = (assets_by_index[pair[role]] for role in ('lock', 'home'))
    indexes = {lock['index'], home['index']}
    if len(indexes) != 2 or indexes & paired_indexes:
        raise ValueError(f"Repeated wallpaper in pair {pair['title']}")
    pair_source = pair.get('source')
    expected_source = pair_source or pair['post']
    reused_sources = pair.get('reusedSources', {})
    for role, item in (('lock', lock), ('home', home)):
        actual_source = item['source'] if pair_source else item['source'].split('/post/')[-1]
        if actual_source != reused_sources.get(role, expected_source) or item['orientation'] != 'Portrait':
            raise ValueError(f'Invalid portrait or source for {role} in {pair["title"]}')
    paired_indexes.update(indexes)
    screen_pair = {'id': pair.get('id', expected_source), 'title': pair['title'],
                   'lock': lock['id'], 'home': home['id']}
    if pair_source:
        screen_pair['source'] = pair_source
    if reused_sources:
        screen_pair['reusedSources'] = reused_sources
    screen_pairs.append(screen_pair)
collections = [
    {'id': title.lower().replace(' & ', '-and-').replace(' ', '-'), 'title': title,
     'assets': [by_index[idx] for idx in indexes if idx in by_index]}
    for title, indexes in groups.items() if any(idx in by_index for idx in indexes)
]
desktop = [asset['id'] for asset in assets if asset['orientation'] == 'Landscape']
seasonal = [asset['id'] for asset in assets if asset['category'] == 'Seasonal']
if desktop:
    collections.append({'id': 'wide-open', 'title': 'Wide Open', 'assets': desktop})
if seasonal:
    collections.append({'id': 'holiday-patterns', 'title': 'Holiday Patterns', 'assets': seasonal})
if screen_pairs:
    collections.insert(0, {'id': 'lock-and-home', 'title': 'Lock & Home',
                           'assets': [pair[role] for pair in screen_pairs for role in ('lock', 'home')]})
threads_collections = catalog / 'threads-collections.json'
if threads_collections.exists():
    for group in json.loads(threads_collections.read_text()):
        members = list(dict.fromkeys(by_index[index] for index in group['indexes']))
        if len(members) > 1:
            collections.append({'id': group['id'], 'title': group['title'], 'assets': members})
series = [
    ('beyond-earth', 'Beyond Earth', 'Infinite Horizons'),
    ('geometric-studies', 'Geometric Studies', 'Void Studies'),
    ('frozen-botanical', 'Frozen Botanical', 'Eternal Bloom'),
    ('f1-safety-cars', 'F1 Safety Cars', 'F1 safety cars'),
    ('nineties-street', '90s Street', '90s cars'),
    ('ogerx-macintosh', 'Ogerx Macintosh', 'Ogerx Macintosh'),
    ('frog-moods', 'Frog Moods', 'Frog Moods'),
]
for collection_id, title, tag in series:
    matching = [asset['id'] for asset in assets if tag in asset['tags']]
    if matching:
        collections.append({'id': collection_id, 'title': title, 'assets': matching})
next_library = catalog / 'library.next.json'
next_library.write_text(json.dumps({'wallpapers': assets, 'collections': collections, 'screenPairs': screen_pairs}, indent=2))
next_library.replace(catalog / 'library.json')
def post_id(url):
    return url.split('/post/')[-1]
reviewed = {post_id(asset['source']) for asset in assets}
review_file = catalog / 'threads-review.json'
slide_reviews = json.loads(review_file.read_text()) if review_file.exists() else {}
retry_file = catalog / 'threads-retries.json'
retries = json.loads(retry_file.read_text()) if retry_file.exists() else {}
sources = []
for url in threads:
    source_id = post_id(url)
    review = slide_reviews.get(source_id)
    if review:
        outcomes = review['slides']
        statuses = {slide['status'] for slide in outcomes}
        if 'imported' in statuses:
            status = 'carousel reviewed and originals imported'
        elif 'exact duplicate' in statuses:
            status = 'carousel reviewed with originals already imported'
        else:
            status = 'carousel reviewed with no standalone original'
        sources.append({'url': url, 'status': status, 'slides': outcomes})
    else:
        status = 'has imported artwork; carousel coverage unverified' if source_id in reviewed else 'no original attached in Notion'
        source = {'url': url, 'status': status}
        if source_id in retries:
            source['lastAttempt'] = retries[source_id]
        sources.append(source)
(catalog / 'audit.json').write_text(json.dumps({
    'attachments': audit,
    'sources': sources,
}, indent=2))
print(f'{len(assets)} unique originals, {len(rows) - len(assets)} repeated or missing entries, {len(threads)} source posts')
