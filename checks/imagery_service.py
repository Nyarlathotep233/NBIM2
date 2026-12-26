"""Local imagery for the 7452 terrain. Run using the map_service.py environment.

Contains modified Copernicus Sentinel data 2023. Public Sentinel-2 COG:
https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/32/T/LS/2023/9/S2A_32TLS_20230926_0_L2A/TCI.tif
"""
from hashlib import sha256
from math import floor
from pathlib import Path
import warnings

from mapproxy.wsgiapp import make_wsgi_app
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window
from waitress import serve

from .terrain_service import bounds, ZOOM, X, Y, NX, NY

YEAR = 2023
SOURCE = Path('.lab/samples/maps/S2A_32TLS_20230926_0_L2A-TCI.tif')
ROOT = Path('.lab/maps/alps').resolve()
LAST = 11


def pyramid():
    assert sha256(SOURCE.read_bytes()).hexdigest() == '1a4b1b329438554265fd578ce1884625899324489ff43e265981cd7a0611b340'
    west, south, east, north = bounds(ZOOM, X, Y, NX, NY)
    warnings.filterwarnings('ignore', category=rasterio.errors.NotGeoreferencedWarning)
    with rasterio.open(SOURCE) as data:
        assert data.crs.to_epsg() == 32632 and data.nodata == 0 and data.count == 3
        for z in range(LAST+1):
            rows = 2**z
            span = 180 / rows
            # Include the DEM extent plus the sampling border. Nodata is
            # transparent, not a second image or an opaque background.
            paths = [(x, y, ROOT / 'tiles' / str(z) / str(x) / f'{y}.png')
                     for x in range(max(0, floor((west+180)/span)-1), min(rows*2, floor((east+180)/span)+2))
                     for y in range(max(0, floor((south+90)/span)-1), min(rows, floor((north+90)/span)+2))]
            pending = [a for a in paths if not a[2].exists()]
            if not pending:
                continue
            print('geographic', z, len(pending), flush=True)
            pixels = rows * 256
            basis = from_bounds(-180, -90, 180, 90, pixels*2, pixels)
            with WarpedVRT(data, crs='EPSG:4326', transform=basis, width=pixels*2, height=pixels,
                           add_alpha=True, resampling=Resampling.bilinear) as source:
                for x, y, path in pending:
                    block = source.read(window=Window(x*256, (rows-y-1)*256, 256, 256))
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with rasterio.open(path, 'w', driver='PNG', dtype='uint8',
                                       count=4, width=256, height=256) as dest:
                        dest.write(block)


def prepare():
    pyramid()
    config = ROOT / 'server.yaml'
    config.write_text(f"""
services:
  wms:
    srs: ['EPSG:4326', 'EPSG:3857']
    md:
      title: Sentinel-2 · Contains modified Copernicus Sentinel data {YEAR}
  wmts:
    kvp: true
    restful: true
  tms:
    use_grid_names: true
    origin: sw
layers:
  - name: alps
    title: Contains modified Copernicus Sentinel data {YEAR}
    sources: [alps_cache]
caches:
  alps_cache:
    grids: [geographic]
    format: image/png
    sources: []
    cache:
      type: file
      directory: tiles
      directory_layout: tms
grids:
  geographic:
    srs: 'EPSG:4326'
    origin: sw
    res: {[180/256/2**z for z in range(LAST+1)]}
""", encoding='utf8')
    return make_wsgi_app(str(config))


if __name__ == '__main__':
    serve(prepare(), host='127.0.0.1', port=7454, threads=8)
