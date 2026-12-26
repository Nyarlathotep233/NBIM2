"""Use GEOS to find interior locations independently of the viewer tessellation."""
import json
from pathlib import Path

from shapely import Polygon, STRtree, maximum_inscribed_circle, unary_union
from shapely.geometry import shape

root = Path('.lab/samples/vectors')


def read(name):
    return json.loads((root / (name+'.geojson')).read_bytes())['features']


def interior(p):
    return list(maximum_inscribed_circle(p, tolerance=1e-7).coords[0])


def points():
    shapes = []
    buildings = []
    holes = []
    for f in read('manhattan'):
        geom = shape(f['geometry'])
        assert geom.is_valid
        props = f['properties']
        shapes.append(geom)
        buildings.append([*interior(geom), float(props['height_roof'])*0.3048, props['doitt_id']])
        holes.extend(Polygon(h) for p in geom.geoms for h in p.interiors)
    occupied = unary_union(shapes)
    open_parts = [hole.difference(occupied) for hole in holes]
    voids = [interior(p) for p in open_parts if not p.is_empty and p.area > 1e-12]
    parks = [[*interior(shape(f['geometry'])), f['properties']['gisobjid']] for f in read('parks')]
    monuments = [[*f['geometry']['coordinates'], f['properties']['number']] for f in read('monuments')]
    features = read('streets')
    streets = [shape(f['geometry']) for f in features]
    ids = [f['properties']['physicalid'] for f in features]
    index = STRtree(streets)
    roads = []
    for line, key in zip(streets, ids, strict=True):
        location = line.interpolate(.5, normalized=True)
        same = index.query(location, predicate='dwithin', distance=1e-8)
        roads.append([*location.coords[0], key, [ids[i] for i in same]])
    return dict(buildings=buildings, voids=voids, holes=len(holes), parks=parks, roads=roads, monuments=monuments)


if __name__ == '__main__':
    print(json.dumps(points()))
