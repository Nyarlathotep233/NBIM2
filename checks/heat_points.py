"""Independent geographic reference. Public NYC Parks monuments: one point = one occurrence."""
import json
from pathlib import Path

from pyproj import Transformer

if __name__ == '__main__':
    path = Path('.lab/samples/vectors/monuments.geojson')
    transform = Transformer.from_pipeline(
        '+proj=pipeline +step +proj=cart +ellps=WGS84 '
        '+step +proj=topocentric +ellps=WGS84 +lon_0=-74.008 +lat_0=40.7085 +h_0=0')
    print('X,Z,权重')
    for f in json.loads(path.read_bytes())['features']:
        assert f['geometry']['type'] == 'Point'
        longitude,latitude = f['geometry']['coordinates']
        east,north,_ = transform.transform(longitude,latitude,0)
        print(f'{east:.6f},{-north:.6f},1')
