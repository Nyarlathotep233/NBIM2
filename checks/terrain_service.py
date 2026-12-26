"""Small regional quantized-mesh service for real terrain regression, loopback only.

NOAA NCEI ETOPO 2022 15s N60E000, https://doi.org/10.25921/fd45-gt74
./.lab/maps/venv: see map_service.py plus quantized-mesh-encoder 0.5.0.
"""
from hashlib import sha256
from gzip import compress
from io import BytesIO
import json
from pathlib import Path

import numpy as np
from quantized_mesh_encoder import encode
import rasterio
from waitress import serve

DATA = Path('.lab/samples/terrain')
ZOOM = 8
LAST = 10
X, Y = 265, 193
NX, NY = 3, 2


def dem():
    def read(key, digest):
        path = DATA / f'ETOPO_2022_v1_15s_N60E000_{key}.tif'
        assert sha256(path.read_bytes()).hexdigest() == digest
        with rasterio.open(path) as ds:
            assert ds.units == ('metre',)
            data = ds.read(1, masked=True)
            assert not np.ma.getmaskarray(data).any() and np.isfinite(data.data).all()
            return ds.transform, ds.crs.to_epsg(), data.data
    transform, epsg, elevation = read('surface', 'd69dbf93dcf2f11fb008a57223da41092921ea2f81ef6eeb1807d50609586557')
    affine, crs, geoid = read('geoid', 'd0117603402260190909579e31e5c65a2ddc40894fc3d65f36d8697a1647cda2')
    assert epsg == 9518 and crs == 4326 and affine == transform and geoid.shape == elevation.shape
    # NOAA ETOPO user guide: add the matching geoid undulation to get WGS84 h.
    return transform, elevation.astype(np.float64) + geoid


def bounds(z, x, y, nx=1, ny=1):
    step = 180 / 2**z
    return (x*step-180, y*step-90, (x+nx)*step-180, (y+ny)*step-90)


def build_tile(z, x, y, grid, data):
    west, south, east, north = extent = bounds(z, x, y)
    # Keep the actual source centres at full resolution. Adjacent tiles sample
    # identical positions on shared edges, interpolated only inside coverage.
    stride = 2**(LAST-z)
    cols = grid.c + grid.a*(np.arange(0, data.shape[1], stride)+.5)
    rows = grid.f + grid.e*(np.arange(0, data.shape[0], stride)+.5)
    u, v = np.meshgrid(np.r_[west, cols[(cols > west) & (cols < east)], east],
                       np.r_[south, rows[(rows > south) & (rows < north)][::-1], north])
    xf, yf = ~grid * (u, v)
    xf, yf = xf-.5, yf-.5
    i, j = np.floor(xf).astype(int), np.floor(yf).astype(int)
    assert i.min() >= 0 and j.min() >= 0 and i.max()+1 < data.shape[1] and j.max()+1 < data.shape[0]
    dx, dy = xf-i, yf-j
    h = ((1-dx)*data[j, i]+dx*data[j, i+1])*(1-dy) + ((1-dx)*data[j+1, i]+dx*data[j+1, i+1])*dy
    return mesh(u, v, h, extent)


def mesh(u, v, h, extent, extensions=()):
    vertices = np.stack([u, v, h], axis=-1).reshape(-1, 3)
    ids = np.arange(u.size).reshape(u.shape)
    a, b, c, d = ids[:-1, :-1], ids[:-1, 1:], ids[1:, 1:], ids[1:, :-1]
    faces = np.stack([a, b, c, a, c, d], axis=-1).ravel()
    # The encoder requires first-use vertex order for its high-water marks.
    _, first = np.unique(faces, return_index=True)
    order = first.argsort()
    body = BytesIO()
    encode(body, vertices[order], order.argsort()[faces], bounds=extent, extensions=extensions)
    return body.getvalue()


def prepare():
    grid, data = dem()
    availability = [[] for _ in range(ZOOM)]
    output = {}
    for z in range(ZOOM, LAST+1):
        f = 2**(z-ZOOM)
        availability.append([dict(startX=X*f, startY=Y*f, endX=(X+NX)*f-1, endY=(Y+NY)*f-1)])
        for x in range(X*f, (X+NX)*f):
            for y in range(Y*f, (Y+NY)*f):
                output[f'/alps/{z}/{x}/{y}.terrain'] = compress(build_tile(z, x, y, grid, data), mtime=0)
    descriptor = dict(tilejson="2.1.0", name="Alps", version="1.0.0", format="quantized-mesh-1.0",
                      attribution="NOAA NCEI · ETOPO 2022", projection="EPSG:4326", scheme="tms",
                      minzoom=ZOOM, maxzoom=LAST, bounds=bounds(ZOOM, X, Y, NX, NY),
                      tiles=["{z}/{x}/{y}.terrain"], available=availability)
    print(len(output), 'tiles', sum(map(len, output.values())), 'bytes', descriptor['bounds'], flush=True)
    output['/alps/layer.json'] = json.dumps(descriptor).encode()
    versioned = dict(descriptor, version="1.2.0", tiles=["{z}/{x}/{y}.terrain?v={version}"])
    output['/alps-version/layer.json'] = json.dumps(versioned).encode()

    def application(environ, start_response):
        path = environ['PATH_INFO']
        if path.startswith('/alps-version/') and path.endswith('.terrain') and environ['QUERY_STRING'] == "v=1.2.0":
            path = '/alps/' + path[len('/alps-version/'):]
        if path not in output:
            start_response('404 Not Found', [('Content-Type', 'text/plain')])
            return [b'Outside coverage']
        kind = 'application/json' if path.endswith('.json') else 'application/vnd.quantized-mesh'
        headers = [('Content-Type', kind)]
        if path.endswith('.terrain'):
            headers.append(('Content-Encoding', 'gzip'))
        start_response('200 OK', headers)
        return [output[path]]
    return application


if __name__ == '__main__':
    serve(prepare(), host='127.0.0.1', port=7452, threads=4)
