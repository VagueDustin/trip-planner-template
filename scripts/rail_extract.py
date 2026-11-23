"""The rail routes in an OpenStreetMap extract, as the Overpass API would answer scripts/build-rail.mjs.

build-rail.mjs runs this for --pbf (when the public Overpass servers are down or busy):

    python scripts/rail_extract.py <extract.osm.pbf> <south,west,north,east> <meta.json> <tracks.json>

meta.json: the subway, train, light rail and monorail routes with a stop or track in the box (tags
and members), their route masters, and their member nodes in the box. tracks.json: their railway
ways that reach into the box, with node ids and geometry. Needs pyosmium (pip install osmium).
"""
import json
import sys

import osmium

KINDS = {'subway', 'train', 'light_rail', 'monorail'}
TRACK = {'rail', 'subway', 'light_rail', 'monorail', 'narrow_gauge', 'tram', 'construction', 'preserved'}
TYPES = {'n': 'node', 'w': 'way', 'r': 'relation'}


def main(pbf, box, meta_out, tracks_out):
    s, w, n, e = map(float, box.split(','))
    inside = lambda lat, lon: s <= lat <= n and w <= lon <= e

    # Relations first: the routes and their masters, and the ways and nodes they name.
    routes, masters = {}, {}
    for r in osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(osmium.filter.TagFilter(('type', 'route'), ('type', 'route_master'))):
        tags = dict(r.tags)
        rel = {'type': 'relation', 'id': r.id, 'tags': tags,
               'members': [{'type': TYPES[m.type], 'ref': m.ref, 'role': m.role} for m in r.members]}
        if tags.get('type') == 'route' and tags.get('route') in KINDS:
            routes[r.id] = rel
        elif tags.get('type') == 'route_master':
            masters[r.id] = rel
    way_ids = {m['ref'] for r in routes.values() for m in r['members'] if m['type'] == 'way'}
    member_nodes = {m['ref'] for r in routes.values() for m in r['members'] if m['type'] == 'node'}

    ways = {}
    for x in osmium.FileProcessor(pbf, osmium.osm.WAY).with_filter(osmium.filter.IdFilter(way_ids)):
        if x.tags.get('railway') in TRACK:
            ways[x.id] = [nd.ref for nd in x.nodes]
    wanted = member_nodes | {i for ns in ways.values() for i in ns}

    at, stops = {}, {}
    for x in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(wanted)):
        at[x.id] = (x.location.lat, x.location.lon)
        if x.id in member_nodes:
            stops[x.id] = {'type': 'node', 'id': x.id, 'lat': x.location.lat, 'lon': x.location.lon, 'tags': dict(x.tags)}

    # Then the box, as Overpass's (bbox) filters it: ways that reach into it, nodes in it, routes with either.
    ways = {i: ns for i, ns in ways.items() if any(k in at and inside(*at[k]) for k in ns)}
    stops = {i: nd for i, nd in stops.items() if inside(nd['lat'], nd['lon'])}
    kept = [r for r in routes.values() if any((m['type'] == 'way' and m['ref'] in ways) or (m['type'] == 'node' and m['ref'] in stops) for m in r['members'])]
    ids = {r['id'] for r in kept}
    over = [m for m in masters.values() if any(x['type'] == 'relation' and x['ref'] in ids for x in m['members'])]

    with open(meta_out, 'w', encoding='utf8') as f:
        json.dump({'elements': kept + over + list(stops.values())}, f, ensure_ascii=False)
    with open(tracks_out, 'w', encoding='utf8') as f:
        json.dump({'elements': [{'type': 'way', 'id': i, 'nodes': [k for k in ns if k in at],
                                 'geometry': [{'lat': at[k][0], 'lon': at[k][1]} for k in ns if k in at]} for i, ns in ways.items()]}, f)
    print(f'{pbf}: {len(kept)} routes, {len(over)} masters, {len(stops)} stops, {len(ways)} track ways')


if __name__ == '__main__':
    main(*sys.argv[1:5])
