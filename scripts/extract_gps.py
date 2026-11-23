"""Pull GPS + capture time from photos/videos into a CSV. Read-only on the source."""
import csv, os, re, struct, sys
from concurrent.futures import ThreadPoolExecutor
import exifread

IMG = {'.jpg', '.jpeg', '.heic', '.png', '.dng', '.arw', '.tif', '.tiff'}
VID = {'.mov', '.mp4'}


def ratio(v):
    return float(v.num) / float(v.den) if v.den else 0.0


def dms(tag, ref):
    d, m, s = (ratio(x) for x in tag.values)
    val = d + m / 60 + s / 3600
    return -val if str(ref).strip() in ('S', 'W') else val


def read_image(path):
    with open(path, 'rb') as f:
        t = exifread.process_file(f, details=False)
    row = {'model': str(t.get('Image Model', '')).strip(),
           'time': str(t.get('EXIF DateTimeOriginal', t.get('Image DateTime', ''))).strip(),
           'offset': str(t.get('EXIF OffsetTimeOriginal', '')).strip()}
    lat, lon = t.get('GPS GPSLatitude'), t.get('GPS GPSLongitude')
    if lat and lon:
        row['lat'] = round(dms(lat, t.get('GPS GPSLatitudeRef', 'N')), 6)
        row['lon'] = round(dms(lon, t.get('GPS GPSLongitudeRef', 'E')), 6)
    return row


def find_moov(f):
    """Walk top-level atoms with seeks so big videos aren't read in full."""
    f.seek(0, 2); end = f.tell(); pos = 0
    while pos + 8 <= end:
        f.seek(pos)
        size, kind = struct.unpack('>I4s', f.read(8))
        hdr = 8
        if size == 1:
            size = struct.unpack('>Q', f.read(8))[0]; hdr = 16
        elif size == 0:
            size = end - pos
        if kind == b'moov':
            f.seek(pos + hdr)
            return f.read(size - hdr)
        if size < 8:
            break
        pos += size
    return b''


ISO6709 = re.compile(rb'([+-]\d{1,2}\.\d{2,})([+-]\d{1,3}\.\d{2,})')
QT_DATE = re.compile(rb'(20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d{2}:?\d{2})')
QT_MODEL = re.compile(rb'(iPhone[ \w]{0,20})')


def read_video(path):
    with open(path, 'rb') as f:
        moov = find_moov(f)
    row = {}
    g = ISO6709.search(moov)
    if g:
        row['lat'], row['lon'] = float(g.group(1)), float(g.group(2))
    d = QT_DATE.search(moov)
    if d:
        row['time'] = d.group(1).decode()
    m = QT_MODEL.search(moov)
    if m:
        row['model'] = m.group(1).decode().strip()
    return row


def one(path):
    ext = os.path.splitext(path)[1].lower()
    row = {'file': path, 'kind': ext[1:]}
    try:
        row.update(read_image(path) if ext in IMG else read_video(path))
    except Exception as e:
        row['error'] = f'{type(e).__name__}: {e}'
    return row


def main(out, *roots):
    files = [os.path.join(dp, n) for r in roots for dp, _, ns in os.walk(r) for n in ns
             if os.path.splitext(n)[1].lower() in IMG | VID]
    with ThreadPoolExecutor(16) as ex:
        rows = list(ex.map(one, files))
    cols = ['file', 'kind', 'time', 'offset', 'lat', 'lon', 'model', 'error']
    with open(out, 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
    gps = sum('lat' in r for r in rows)
    print(f'{len(rows)} files, {gps} with GPS, {sum("error" in r for r in rows)} errors -> {out}')


if __name__ == '__main__':
    main(sys.argv[1], *sys.argv[2:])
