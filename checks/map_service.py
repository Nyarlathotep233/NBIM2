"""Reproducible local WMS, WMTS and TMS verification service, not needed in production.

Use isolated .lab/maps/venv with rasterio 1.5.2, MapProxy 8.1.1, waitress 3.0.2.
Natural Earth I 1:50m, shaded relief, v3.2.0 (public domain).
https://www.naturalearthdata.com/downloads/50m-raster-data/50m-natural-earth-1/
Place NE1_50M_SR.zip and NE1_50M_SR_W.zip from the publisher in .lab/samples/maps/.
"""
from pathlib import Path
from hashlib import sha256
from math import pi
import sqlite3

from mapproxy.wsgiapp import make_wsgi_app
import rasterio
from rasterio.enums import Resampling
from rasterio.shutil import copy
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from waitress import serve


def convert(filename, digest, dest):
    base = Path('.lab/maps').resolve()
    base.mkdir(parents=True, exist_ok=True)
    source = Path('.lab/samples/maps/', filename + '.zip').resolve()
    assert sha256(source.read_bytes()).hexdigest() == digest
    target = base / dest
    if not target.exists():
        extent = 6378137 * pi
        size = 256 * 2**5
        transform = from_bounds(-extent, -extent, extent, extent, size, size)
        with rasterio.open('/vsizip/' + source.as_posix() + f'/{filename}/{filename}.tif') as src:
            assert src.crs.to_epsg() == 4326
            with WarpedVRT(src, crs='EPSG:3857', width=size, height=size, transform=transform,
                           resampling=Resampling.bilinear) as tiles:
                copy(tiles, target, driver='MBTiles', tile_format='JPEG', quality='95')
        with rasterio.open(target, 'r+', tile_format='JPEG', quality=95) as dataset:
            dataset.build_overviews([2, 4, 8, 16, 32], Resampling.average)
    with sqlite3.connect(target) as db:
        counts = db.execute('select zoom_level,count(*) from tiles group by zoom_level order by 1').fetchall()
        print('Natural Earth', counts, flush=True)
        assert counts == [(z, 4**z) for z in range(6)]

def geodetic(base):
    # A separate EPSG:4326 pyramid, not the polar edges of a Web Mercator tile.
    source = Path('.lab/samples/maps/NE1_50M_SR_W.zip').resolve()
    with rasterio.open('/vsizip/' + source.as_posix() + '/NE1_50M_SR_W/NE1_50M_SR_W.tif') as data:
        assert data.crs.to_epsg() == 4326
        for z in range(5):
            rows = 2**z
            directory = base / 'geographic' / str(z)
            paths = [(x, y, directory / str(x) / f'{y}.jpeg') for x in range(rows*2) for y in range(rows)]
            if all(path.exists() for _, _, path in paths):
                continue
            pixels = data.read(out_shape=(3, rows*256, rows*512), resampling=Resampling.average)
            for x, y, path in paths:
                path.parent.mkdir(parents=True, exist_ok=True)
                i, j = x*256, (rows-1-y)*256
                with rasterio.open(path, 'w', driver='JPEG', dtype='uint8', quality=95,
                                   count=3, width=256, height=256) as dest:
                    dest.write(pixels[:, j:j+256, i:i+256])


def prepare():
    base = Path('.lab/maps').resolve()
    convert('NE1_50M_SR', 'ae930744c0cf3d10e73c292726b74c81a40490a75829f8299dec9069e5d0e934', 'ne.mbtiles')
    convert('NE1_50M_SR_W', '9e85417223414bbed425aea5dca0f0b4c5661fc94d4f14494140a21a08dfa450', 'water.mbtiles')
    geodetic(base)
    config = base / 'example.yaml'
    config.write_text("""
services:
  wms:
    srs: ['EPSG:3857', 'EPSG:4326']
    md:
      title: NBIM2 local maps
  wmts:
    kvp: true
    restful: true
  tms:
    use_grid_names: true
    origin: sw
layers:
  - name: natural
    title: Natural Earth I
    sources: [natural_tiles]
  - name: oceans
    title: Natural Earth I with Water
    sources: [water_tiles]
  - name: earth
    title: Natural Earth I · WGS 84
    sources: [world_tiles]
caches:
  world_tiles:
    grids: [wgs84]
    format: image/jpeg
    sources: []
    cache:
      type: file
      directory: geographic
      directory_layout: tms
  water_tiles:
    grids: [mercator]
    format: image/jpeg
    sources: []
    cache_dir: .
    cache:
      type: mbtiles
      filename: water.mbtiles
  natural_tiles:
    grids: [mercator]
    format: image/jpeg
    sources: []
    cache_dir: .
    cache:
      type: mbtiles
      filename: ne.mbtiles
grids:
  wgs84:
    srs: 'EPSG:4326'
    origin: sw
    res: [0.703125, 0.3515625, 0.17578125, 0.087890625, 0.0439453125]
  mercator:
    srs: 'EPSG:3857'
    origin: sw
    num_levels: 6
""", encoding='utf8')
    return make_wsgi_app(str(config))


if __name__ == '__main__':
    serve(prepare(), host='127.0.0.1', port=7451, threads=8)
