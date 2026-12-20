"""Import visually reviewed carousel slides from an in-app browser export."""
import hashlib
import json
import re
import sys
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1]
directory = root / 'catalog'
batch_file, review_file = map(Path, sys.argv[1:])
batch = [line.split() for line in batch_file.read_text().splitlines() if line]
review = json.loads(review_file.read_text())
base = Path('/var/folders/33/6hb_7rkd3v74jmphkh8b96480000gn/T/browser-use/assets')
supplement = directory / 'threads-attachments.json'
artwork = directory / 'artwork.tsv'
review_path = directory / 'threads-review.json'
rows = json.loads(supplement.read_text())
reviewed = json.loads(review_path.read_text()) if review_path.exists() else {}
edits = artwork.read_text().splitlines()
known = {hashlib.sha256(file.read_bytes()).hexdigest(): int(file.stem) for file in (root / 'intake').glob('*.image')}
formats = {'JPEG': 'jpg', 'WEBP': 'webp', 'PNG': 'png'}
added = 0
pending = []
for (post, folder, *exported), result in zip(batch, review, strict=True):
    author, post_id = post.split('/')
    url = f'https://www.threads.com/@{author}/post/{post_id}'
    accepted = {entry[0]: entry[1:] for entry in result['keep']}
    existing = result.get('existing', {})
    method = result.get('method', 'ThreadsDL in the in-app browser')
    outcomes = []
    for slide, filename in enumerate(exported, 1):
        if str(slide) in existing:
            index = existing[str(slide)]
            downloaded = (base / folder / filename).read_bytes()
            if (root / 'intake' / f'{index}.image').read_bytes() != downloaded:
                raise ValueError(f'Slide {slide} of {post_id} does not match existing original {index}')
            outcomes.append({'slide': slide, 'status': 'exact duplicate', 'originalIndex': index})
            continue
        if slide not in accepted:
            outcomes.append({'slide': slide, 'status': result['exclude'].get(str(slide), 'excluded during visual review')})
            continue
        title, category, tags = accepted[slide]
        payload = (base / folder / filename).read_bytes()
        checksum = hashlib.sha256(payload).hexdigest()
        if checksum in known:
            outcomes.append({'slide': slide, 'status': 'exact duplicate', 'originalIndex': known[checksum]})
            continue
        with Image.open(base / folder / filename) as image:
            extension = formats[image.format]
            width, height = image.size
            image.verify()
        index = max(known.values(), default=-1) + 1
        slug = re.sub(r'[^a-z0-9]+', '-', title.lower()).strip('-') or 'wallpaper'
        entry = {'index': index, 'title': title, 'source': url, 'section': category,
                 'name': f'{slug}-{post_id.lower().replace("_", "-")}-{slide}.{extension}',
                 'note': f'{method}, slide {slide} at {width} × {height}', 'slide': slide}
        pending.append((index, payload))
        edits.append(f'{index}\t{title}\t{category}\t{tags}')
        rows.append(entry)
        known[checksum] = index
        outcomes.append({'slide': slide, 'status': 'imported', 'index': index})
        added += 1
    reviewed[post_id] = {'url': url, 'slides': outcomes, 'method': method}
for index, payload in pending:
    (root / 'intake' / f'{index}.image').write_bytes(payload)
supplement.write_text(json.dumps(rows, indent=2))
artwork.write_text('\n'.join(edits) + '\n')
review_path.write_text(json.dumps(reviewed, indent=2))
print(f'Imported {added} originals across {len(batch)} reviewed posts')
