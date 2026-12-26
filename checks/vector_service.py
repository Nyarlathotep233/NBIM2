"""Serve only the local NYC Open Data samples. See docs/samples.md."""
from pathlib import Path
from waitress import serve

ROOT = Path('.lab/samples/vectors')
FILES = {'blocks.geojson', 'manhattan.geojson', 'monuments.kml'}
FILES.update(name + suffix for name in ('parks', 'streets')
             for suffix in ('.shp', '.dbf', '.prj', '.cpg', '.zip'))


def service(env, start):
    name = env['PATH_INFO'][1:]
    if name not in FILES or env['REQUEST_METHOD'] != 'GET' or not (ROOT / name).is_file():
        start('404 Not Found', [])
        return []
    start('200 OK', [('Content-Type', 'application/octet-stream')])
    return [(ROOT / name).read_bytes()]


if __name__ == '__main__':
    serve(service, host='127.0.0.1', port=7455, threads=4)
