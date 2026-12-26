"""World quantized-mesh with subtree availability. Real, decimated geoid; not a ground DEM.
Use the terrain_service environment. NGA EGM2008 via GMT, earth_geoid_30m_g.grd.
"""
from gzip import compress
from hashlib import sha256
import json
from struct import pack

import numpy as np
from quantized_mesh_encoder import MetadataExtension
import rasterio
from waitress import serve

from .terrain_service import DATA, bounds, mesh

LAST = 3


def prepare():
    path = DATA / 'earth_geoid_30m_g.grd'
    assert sha256(path.read_bytes()).hexdigest() == 'af594a34286d9d1f191baee9629ff61ba2ca84a0b1ec87c392f0f68c49b86a68'
    with rasterio.open(path) as ds:
        assert ds.shape == (361, 721)
        values = ds.read(1, masked=True)
        assert not np.ma.getmaskarray(values).any()
        grid = np.flipud(values.data).astype(float) * ds.scales[0] + ds.offsets[0]
    layer = dict(tilejson='2.1.0', name='EGM2008', version='1.4.0', format='quantized-mesh-1.0',
                 attribution='NGA · EGM2008 via GMT', scheme='tms', maxzoom=LAST, extensions=['metadata'],
                 metadataAvailability=2, tiles=['{z}/{x}/{y}.terrain?v={version}'])
    # Explicit empty legacy list on one route: the metadata extension is authoritative.
    response = {'/geoid/layer.json': json.dumps(layer).encode(),
                '/legacy/layer.json': json.dumps(dict(layer, available=[[]])).encode()}
    for level in range(LAST + 1):
        for x in range(2 ** (level + 1)):
            for y in range(2 ** level):
                extent = bounds(level, x, y)
                west, south, east, north = extent
                u, v = np.meshgrid(np.linspace(west, east, 46), np.linspace(south, north, 46))
                h = grid[((v+90)*2).astype(int), ((u+180)*2).astype(int)]
                blocks = []
                if level % 2 == 0:
                    for distance in range(1, min(2, LAST-level)+1):
                        factor = 2 ** distance
                        blocks.append([dict(startX=x*factor, startY=y*factor, endX=(x+1)*factor-1, endY=(y+1)*factor-1)])
                # 0.5.0 adds the extension header but expects the caller to include
                # Metadata.jsonLength in the payload (not the UTF-8 text alone).
                payload = json.dumps({'available': blocks}, separators=(',', ':')).encode()
                extensions = [MetadataExtension(data=pack('<I', len(payload))+payload)] if blocks else []
                body = mesh(u, v, h, extent, extensions)
                response[f'/{level}/{x}/{y}.terrain'] = compress(body, mtime=0)
    print(len(response)-2, 'tiles', sum(map(len, response.values())), 'bytes', flush=True)

    def application(environ, start_response):
        path = environ['PATH_INFO']
        if path in response and path.endswith('/layer.json'):
            start_response('200 OK', [('Content-Type', 'application/json')])
            return [response[path]]
        if environ['QUERY_STRING'] != 'extensions=metadata&v=1.4.0' or 'extensions=metadata' not in environ.get('HTTP_ACCEPT',''):
            start_response('406 Not Acceptable', [('Content-Type', 'text/plain')])
            return [b'Expected metadata and version']
        part = path.split('/', 2)
        key = '/' + part[-1]
        if len(part) != 3 or part[1] not in ('geoid', 'legacy') or key not in response or not key.endswith('.terrain'):
            start_response('404 Not Found', [('Content-Type', 'text/plain')])
            return [b'No tile']
        start_response('200 OK', [('Content-Type', 'application/vnd.quantized-mesh'), ('Content-Encoding', 'gzip')])
        return [response[key]]
    return application


if __name__ == '__main__':
    serve(prepare(), host='127.0.0.1', port=7456, threads=4)
