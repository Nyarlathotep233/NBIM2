"""Build the optional NYC Open Data fixture with GDAL, outside the app environment."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

from pyogrio import raw
from pyproj import Transformer
import shapely


SOURCES = [
    ('manhattan', '5zhs-2jue', 'the_geom,doitt_id,name,height_roof,feature_code,construction_year'),
    ('blocks', 'wmsu-5muw', 'the_geom,geoid,cb2020,shape_area'),
    ('streets', 'inkn-q76z', 'the_geom,physicalid,rw_type'),
    ('parks', 'enfh-gkve', 'multipolygon,gisobjid,signname,typecategory'),
    ('monuments', '6rrm-vxj9', 'shape,number,name')
]


def source(name, route, fields):
    geom, key, *_ = fields.split(',')
    where = (f'within_box({geom},40.7142,-74.018,40.7017,-74.001) AND height_roof > 0'
             if name == 'manhattan' else f'within_box({geom},40.7165,-74.020,40.699,-73.998)')
    query = urlencode({'$select': fields, '$where': where, '$order': key, '$limit': '12000'})
    return f'https://data.cityofnewyork.us/resource/{route}.geojson?{query}'


def derive(path):
    meta, _, geom, values = raw.read(path)
    if path.stem == 'monuments':
        raw.write(path.with_suffix('.kml'), geom, values, meta['fields'], driver='LIBKML',
                  crs=meta['crs'], geometry_type=meta['geometry_type'])
    elif path.stem in ('streets', 'parks'):
        proj = Transformer.from_crs(4326, 32618, always_xy=True)
        projected = shapely.transform(shapely.from_wkb(geom), proj.transform, interleaved=False)
        raw.write(path.with_suffix('.shp'), shapely.to_wkb(projected), values, meta['fields'],
                  driver='ESRI Shapefile', crs='EPSG:32618', geometry_type=meta['geometry_type'], encoding='utf8')
        with ZipFile(path.with_suffix('.zip'), 'x', compression=ZIP_DEFLATED) as archive:
            for ext in ['.shp', '.shx', '.dbf', '.prj', '.cpg']:
                archive.write(path.with_suffix(ext), path.stem+ext)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--offline', type=Path, help='directory with the five original GeoJSON responses')
    parser.add_argument('--output', type=Path, default=Path('.lab/samples/vectors'))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    for name, route, fields in SOURCES:
        dest = args.output/(name+'.geojson')
        if args.offline:
            data = (args.offline/dest.name).read_bytes()
        else:
            with urlopen(source(name, route, fields), timeout=60) as reply:
                data = reply.read()
        count = len(json.loads(data)['features'])
        if not 0 < count < 12000:
            raise ValueError(f'{name}: empty or at the query limit')
        print(name, count, sha256(data).hexdigest())
        dest.write_bytes(data)
        derive(dest)
