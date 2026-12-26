"""Quantify the projector footprint against the source frames and DEM hits."""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image


def decode(time):
    data = subprocess.check_output(['ffmpeg','-loglevel','error','-ss',str(time),'-i',
                                    '.lab/samples/videos/flower.webm','-frames:v','1',
                                    '-f','rawvideo','-pix_fmt','rgb24','-'])
    return np.frombuffer(data,dtype=np.uint8).reshape((540,960,3)).astype(float)


def measure(folder):
    doc=json.loads((folder/'report.json').read_bytes())
    measured={}
    for name in ['terrain','linked','raster']:
        def view(suffix):
            with Image.open(folder/(name+'-'+suffix+'.png')) as im:
                return np.asarray(im,dtype=float)[:,:,:3]

        bare=view('bare')
        grid=doc[name]['grid']
        heights=[r['h'] for r in grid if r['inside']]
        stats=measured[name]=dict(low=min(heights),high=max(heights),sampled=len(heights))
        outside=np.array([(r['y'],r['x']) for r in grid if not r['inside']])
        clear=view('clear')
        stats['restoredMAE']=float(np.abs(clear-bare).mean())
        for state,t in [('early',.25),('late',4.55),('angle',4.55)]:
            frame=decode(t)
            pixels=view(state)
            group=doc[name]['tilt'] if state=='angle' else grid
            inside=[r for r in group if r['inside']]
            truth=np.array([frame[int(r['v']*540),int(r['u']*960)] for r in inside])
            flipped=np.array([frame[539-int(r['v']*540),int(r['u']*960)] for r in inside])
            actual=np.array([pixels[r['y'],r['x']] for r in inside])
            def corr(x):
                return float(np.corrcoef(actual.flatten(),x.flatten())[0,1])
            stats[state]=dict(n=len(inside),rgb=corr(truth),flipY=corr(flipped),
                              mae=float(np.abs(actual-truth).mean()))
            if state!='angle':
                diff=(pixels-bare)[outside[:,0],outside[:,1]]
                stats[state]['outsideMAE']=float(np.abs(diff).mean())
    (folder/'pixels.json').write_text(json.dumps(measured,indent=2))
    for name,s in measured.items():
        print(folder.name,name,s['sampled'],round(s['high']-s['low'],1),round(s['restoredMAE'],2),
              [(k,round(o['rgb'],4),round(o['flipY'],4),round(o['mae'],2),o.get('outsideMAE')) for k,o in s.items() if isinstance(o,dict)])
        assert s['restoredMAE']<1
        if name!='raster':
            assert s['high']-s['low']>300
        for k in ['early','late','angle']:
            assert s[k]['rgb']>.9 and s[k]['rgb']>s[k]['flipY'] and s[k].get('outsideMAE',0)<1


if __name__=='__main__':
    for item in sys.argv[2:] or ['webgpu','webgl2']:
        measure(Path('.lab/evidence')/sys.argv[1]/item)
