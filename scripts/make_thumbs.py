"""Make small WebP thumbnails of an earlier trip's photos for each visited place.

Usage: python scripts/make_thumbs.py [<trip>/gps.csv]
Opens the photos read-only at the paths in the CSV (the NAS share), writes
public/thumbs/<hash>.webp and adds `thumbs` to each place in <trip>/visited.json.
Run it after cluster_places.py and osm_labels.py; thumbnails already on disk are reused.
Needs: pip install pillow pillow-heif
"""
import csv, hashlib, json, os, sys
TRIP = os.environ.get('TRIP_DIR', 'trip')  # the trip folder these files belong to
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageOps
import pillow_heif

sys.path.insert(0, os.path.dirname(__file__))
from cluster_places import local_time

pillow_heif.register_heif_opener()
OUT = 'public/thumbs'
WIDTH, QUALITY, PER_PLACE = 320, 70, 3
STILLS = {'.jpg', '.jpeg', '.heic', '.dng'}  # videos and PNG screenshots are skipped


def spread(items, k):
    """Up to k items evenly spaced through a time-sorted list (first, middle, last for k=3)."""
    if len(items) <= k:
        return list(items)
    return [items[round(i * (len(items) - 1) / (k - 1))] for i in range(k)]


def thumb_name(path, t):
    """Stable across NAS remounts: the file name and capture time, not the share path."""
    return hashlib.sha1(f'{os.path.basename(path.replace(chr(92), "/"))}|{t}'.encode()).hexdigest()[:16] + '.webp'


def make(path, dest):
    """Write a WIDTH px wide WebP of `path` to `dest`. False if it can't be read as a photo."""
    if os.path.exists(dest):
        return True
    try:
        with open(path, 'rb') as f, Image.open(f) as src:
            src.draft('RGB', (WIDTH * 2, WIDTH * 2))  # JPEG: decode at a reduced size, much faster
            im = ImageOps.exif_transpose(src)
            if im.width < WIDTH and im.height < WIDTH:
                return False  # a DNG often exposes only a tiny preview
            icc = im.info.get('icc_profile')  # keep colour (Display P3), nothing personal in it
            im = im.convert('RGB')
            im.thumbnail((WIDTH, WIDTH * 4), Image.LANCZOS)
            im.info.clear()  # drop EXIF (GPS, camera, time) and XMP
            im.save(dest + '.tmp', 'WEBP', quality=QUALITY, method=6, **({'icc_profile': icc} if icc else {}))
        with Image.open(dest + '.tmp') as chk:
            assert not chk.getexif() and 'xmp' not in chk.info, f'metadata left in {dest}'
        os.replace(dest + '.tmp', dest)
        return True
    except Exception as e:
        print(f'skip {os.path.basename(path)}: {type(e).__name__}: {e}')
        return False


def main(csv_path=f'{TRIP}/gps.csv'):
    rows = {}
    for r in csv.DictReader(open(csv_path, encoding='utf-8')):
        rows[os.path.basename(r['file'].replace('\\', '/'))] = (local_time(r['time']) or '', r['file'])
    places = json.load(open(f'{TRIP}/visited.json', encoding='utf-8'))
    os.makedirs(OUT, exist_ok=True)

    def place_thumbs(c):
        stills = sorted(rows[f] for f in c['files'] if f in rows and os.path.splitext(f)[1].lower() in STILLS)
        first = spread(stills, PER_PLACE)
        got = []
        for t, path in first + [s for s in stills if s not in first]:  # the rest stand in for unreadable picks
            name = thumb_name(path, t)
            if make(path, os.path.join(OUT, name)):
                got.append((t, name))
            if len(got) == PER_PLACE:
                break
        return [f'thumbs/{n}' for _, n in sorted(got)]

    with ThreadPoolExecutor(8) as ex:
        for c, thumbs in zip(places, ex.map(place_thumbs, places)):
            c['thumbs'] = thumbs

    used = {os.path.basename(t) for c in places for t in c['thumbs']}
    for n in os.listdir(OUT):
        if n not in used:
            os.remove(os.path.join(OUT, n))  # stale thumbnails and .tmp leftovers in our own output folder
    json.dump(places, open(f'{TRIP}/visited.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    size = sum(os.path.getsize(os.path.join(OUT, n)) for n in used)
    print(f'{len(used)} thumbnails for {sum(bool(c["thumbs"]) for c in places)} of {len(places)} places, '
          f'{size / 1e6:.1f} MB')


# self-check: three picks spread through the day, short lists kept whole
assert spread(list(range(10)), 3) == [0, 4, 9] and spread([1, 2], 3) == [1, 2]
assert thumb_name('//nas/a\\IMG_1.JPG', 't') == thumb_name('E:/b/IMG_1.JPG', 't')

if __name__ == '__main__':
    main(*sys.argv[1:])
