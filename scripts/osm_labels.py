"""Label visited places with nearby OSM neighborhoods, stations and landmarks.

Downloads OSM features per region bounding box (Overpass, POST, so no coordinates of
individual photos leave this machine beyond a padded region box), caches them in
<trip>/osm/, then labels <trip>/visited.json in place.
"""
import json, math, os, re, sys, time, urllib.parse, urllib.request
TRIP = os.environ.get('TRIP_DIR', 'trip')  # the trip folder these files belong to
from collections import defaultdict

sys.path.insert(0, os.path.dirname(__file__))
from cluster_places import haversine_m

OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter']  # public mirrors, tried in turn
PAD = 0.03  # degrees around each region's points
FILTERS = [
    'node["place"~"^(suburb|quarter|neighbourhood)$"]',
    'node["railway"="station"]',
    'nwr["tourism"~"^(attraction|museum|viewpoint|theme_park|zoo|aquarium|gallery)$"]',
    'nwr["historic"]["name"]',
    'nwr["leisure"~"^(park|garden)$"]["name"]',
    'nwr["amenity"="place_of_worship"]["name"]',
    'nwr["shop"~"^(anime|games|video_games|collector|model|hobby)$"]',
]


def fetch(bbox, path):
    if os.path.exists(path):
        return json.load(open(path, encoding='utf-8'))
    s, w, n, e = bbox
    q = '[out:json][timeout:180];(' + ''.join(f'{f}({s},{w},{n},{e});' for f in FILTERS) + ');out center tags;'
    body = urllib.parse.urlencode({'data': q}).encode()
    for attempt in range(6):
        req = urllib.request.Request(OVERPASS[attempt % len(OVERPASS)], data=body,
                                     headers={'User-Agent': 'trip-planner/0.1'})
        try:
            data = json.load(urllib.request.urlopen(req, timeout=240))
            break
        except Exception as ex:
            print('  retry', attempt, ex, flush=True); time.sleep(10 * (attempt + 1))
    else:
        print(f'  giving up on {path}; places there keep city-level names', flush=True)
        return []  # not cached, so a later run retries it
    feats = []
    for el in data['elements']:
        t = el.get('tags', {})
        lat = el.get('lat', el.get('center', {}).get('lat'))
        lon = el.get('lon', el.get('center', {}).get('lon'))
        if lat is None or not t.get('name'):
            continue
        kind = ('area' if 'place' in t else 'station' if t.get('railway') == 'station' else
                'shop' if 'shop' in t else 'worship' if t.get('amenity') == 'place_of_worship' else
                'park' if 'leisure' in t else 'sight')
        feats.append({'kind': kind, 'name': t['name'], 'en': t.get('name:en', ''), 'lat': lat, 'lon': lon,
                      'tags': {k: t[k] for k in ('tourism', 'historic', 'shop', 'religion', 'website', 'wikipedia') if k in t}})
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(feats, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
    time.sleep(5)  # be polite to the public Overpass server
    return feats


def nearest(feats, c, kinds, max_m):
    best = None
    for f in feats:
        if f['kind'] in kinds:
            d = haversine_m((c['lat'], c['lon']), (f['lat'], f['lon']))
            if d <= max_m and (best is None or d < best[0]):
                best = (d, f)
    return best and {'name': best[1]['en'] or best[1]['name'], 'local': best[1]['name'], 'm': round(best[0])}


EXIT = re.compile(r'(^|\s)exit\b|出口|stamp|スタンプ', re.I)  # station exits and stamp stands aren't landmarks
NOTABLE_TOURISM = {'attraction', 'museum', 'viewpoint', 'theme_park', 'zoo', 'aquarium', 'gallery'}


def best_sight(feats, c):
    """Pick the landmark a person would name: notable things win over a closer minor shrine or bench."""
    best = None
    for f in feats:
        if f['kind'] not in {'sight', 'park', 'worship', 'shop'} or EXIT.search(f['name'] + ' ' + f['en']):
            continue
        d = haversine_m((c['lat'], c['lon']), (f['lat'], f['lon']))
        t = f['tags']
        notable = 'wikipedia' in t or t.get('tourism') in NOTABLE_TOURISM or f['kind'] == 'shop'
        limit = 200 if notable else 60 if f['kind'] == 'worship' else 90
        if d > limit:
            continue
        weighted = d * (0.4 if notable else 1.0)
        if best is None or weighted < best[0]:
            best = (weighted, d, f)
    return best and {'name': best[2]['en'] or best[2]['name'], 'local': best[2]['name'], 'm': round(best[1])}


def main():
    places = json.load(open(f'{TRIP}/visited.json', encoding='utf-8'))
    by_region = defaultdict(list)
    for c in places:
        by_region[(c['country'], c['region'])].append(c)
    for (cc, region), cs in by_region.items():
        bbox = (min(c['lat'] for c in cs) - PAD, min(c['lon'] for c in cs) - PAD,
                max(c['lat'] for c in cs) + PAD, max(c['lon'] for c in cs) + PAD)
        print(f'{cc} {region}: {len(cs)} places')
        feats = fetch(bbox, f'{TRIP}/osm/{cc}-{region}.json'.replace(' ', '_'))
        for c in cs:
            c['near'] = {'area': nearest(feats, c, {'area'}, 2500),
                         'station': nearest(feats, c, {'station'}, 1500),
                         'sight': best_sight(feats, c)}
    json.dump(places, open(f'{TRIP}/visited.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
