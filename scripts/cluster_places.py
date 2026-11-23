"""Group an earlier trip's photo GPS points into visited places, per day, with offline place names.

Usage: python scripts/cluster_places.py <gps.csv from extract_gps.py>
Writes <trip>/points.json and <trip>/visited.json.
"""
import csv, json, math, os, re, sys
TRIP = os.environ.get('TRIP_DIR', 'trip')  # the trip folder these files belong to
from collections import Counter
import reverse_geocoder as rg

RADIUS_M = 300  # photos within this distance on the same day count as one place


def haversine_m(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371000 * 2 * math.asin(math.sqrt(h))


def local_time(raw):
    """'2022:11:04 14:22:10' or '2022-11-04T14:22:10+0900' -> '2022-11-04T14:22:10' (camera local time)."""
    m = re.match(r'(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d:\d\d:\d\d)', raw or '')
    return f'{m[1]}-{m[2]}-{m[3]}T{m[4]}' if m else None


def main(src):
    pts = []
    for r in csv.DictReader(open(src, encoding='utf-8')):
        if not r['lat']:
            continue
        lat, lon, t = float(r['lat']), float(r['lon']), local_time(r['time'])
        if lon < 100 or not t:  # keep Asia only; US points are home/transit
            continue
        pts.append({'t': t, 'lat': lat, 'lon': lon, 'file': os.path.basename(r['file'])})
    pts.sort(key=lambda p: p['t'])

    places = []
    for p in pts:
        day = p['t'][:10]
        near = [c for c in places if c['day'] == day and haversine_m((c['lat'], c['lon']), (p['lat'], p['lon'])) < RADIUS_M]
        if near:
            c = near[0]
            n = c['count']
            c['lat'] = (c['lat'] * n + p['lat']) / (n + 1)
            c['lon'] = (c['lon'] * n + p['lon']) / (n + 1)
            c['count'] += 1; c['end'] = p['t']; c['files'].append(p['file'])
        else:
            places.append({'day': day, 'start': p['t'], 'end': p['t'], 'lat': p['lat'], 'lon': p['lon'],
                           'count': 1, 'files': [p['file']]})

    names = rg.search([(c['lat'], c['lon']) for c in places], mode=1)
    for c, n in zip(places, names):
        c.update(lat=round(c['lat'], 6), lon=round(c['lon'], 6), area=n['name'], region=n['admin1'], country=n['cc'])

    os.makedirs('data', exist_ok=True)
    json.dump(pts, open(f'{TRIP}/points.json', 'w', encoding='utf-8'), ensure_ascii=False)
    json.dump(places, open(f'{TRIP}/visited.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'{len(pts)} points -> {len(places)} places over {len({c["day"] for c in places})} days')
    print(Counter((c['country'], c['region']) for c in places).most_common())


# self-check: Tokyo Station to Shinjuku Station is about 6.2 km
assert 6000 < haversine_m((35.6812, 139.7671), (35.6896, 139.7006)) < 6400
assert local_time('2022:11:04 14:22:10') == local_time('2022-11-04T14:22:10+0900') == '2022-11-04T14:22:10'

if __name__ == '__main__':
    main(sys.argv[1])
