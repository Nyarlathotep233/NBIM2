"""Cross-check the viewport against independently indexed EPSG:4326 source tiles.

Contains modified Copernicus Sentinel data 2023.
"""
from functools import lru_cache
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image

from checks.map_pixels import linear, srgb


@lru_cache(maxsize=80)
def tile(x, y):
    with Image.open(Path('.lab/maps/alps/tiles/11') / str(x) / f'{y}.png') as image:
        return np.array(image.convert("RGB"), dtype=float)


def pixel(point, invert=False):
    u=(point['longitude']+180)*2048/180
    v=(point['latitude']+90)*2048/180
    if invert:
        v=int(v//2)*4+2-v
    x=int(u)
    y=int(v)
    array=tile(x,y)
    # Bilinear filtering of the four closest texels, in linear colour.
    i,j=np.clip([(u-x)*256-.5, (y+1-v)*256-.5],0,255)
    sx,sy=i%1,j%1
    block=linear(array[[int(j),min(255,int(j)+1)]][:,[int(i),min(255,int(i)+1)]])
    return srgb((block[0,0]*(1-sx)+block[0,1]*sx)*(1-sy)+(block[1,0]*(1-sx)+block[1,1]*sx)*sy)


def check(root):
    data=json.loads((root/'report.json').read_text(encoding='utf8'))
    xy=data['control']
    reference=np.array([pixel(loc) for x,y,loc in xy])
    reversed_y=np.array([pixel(loc,True) for x,y,loc in xy])

    def read(name):
        with Image.open(root/('sdk-'+name+'.png')) as shot:
            return np.asarray(shot.convert('RGB'), dtype=float)

    def correlation(a,b):
        return float(np.corrcoef(a.mean(-1),b.mean(-1))[0,1])

    report={'samples':len(xy)}
    print(root.name,len(xy))
    one=read('one')
    for name in ['one','low','matrix','tiles','epsg3857','flat','on2']:
        img=read(name)
        observed=np.array([img[y,x] for x,y,p in xy])
        v=report[name]=dict(corr=correlation(observed,reference),mirror=correlation(observed,reversed_y),
                            different=np.mean(abs(img-one).max(-1)>2).item())
        print(name, v)
    relief=read('source')
    mid=srgb((linear(one)+linear(relief))*.5)
    residual=abs(read('half')-mid).max(-1)[one.max(axis=-1)<252]
    report['half']=float((residual<2).mean())
    report['resetMax']=float(abs(read('off2')-relief).max())
    print(report['half'], report['resetMax'])
    (root/'pixels.json').write_text(json.dumps(report,indent=2))
    for v in report.values():
        if isinstance(v,dict):
            assert v['corr']>.95 and v['corr']-v['mirror']>.80
    assert max(report[n]['different'] for n in ('tiles','matrix'))<.001
    assert report['half']>.998 and report['resetMax']<=2
    return report


if __name__ == '__main__':
    for name in sys.argv[2:] or ('webgpu','webgl2'):
        check(Path('.lab/evidence') / sys.argv[1] / name)
