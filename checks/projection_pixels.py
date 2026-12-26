"""Compare the independent SDK's authored surfaces and runtime highlights."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def compare(folder):
    report = json.loads((folder / 'report.json').read_bytes())
    ref = report['original']
    assert [report['clean'][k] for k in ('geometries','textures','calls')] == [
        ref[k] for k in ('geometries','textures','calls')]
    assert ref['calls'] == report['image']['calls']

    def pixels(key):
        return np.asarray(Image.open(folder / (key+'.png')).convert('RGB'), np.int16)

    def changed(a, b):
        return int((np.abs(pixels(a)-pixels(b)).max(axis=2)>8).sum())

    counts = {}
    for a, b in [('original','near'), ('original','invisible'), ('original','clean'),
                 ('roof','restored'), ('selected','late'), ('chair','removed')]:
        count = changed(a,b)
        assert count < 10, (a,b,count)
        counts[a+'-'+b] = count
    for a, b in [('original','roof'), ('original','full'), ('original','small'), ('late','updated'),
                 ('updated','restored'), ('chair','fabric'), ('frameA','frameB')]:
        count = changed(a,b)
        assert count > 5000, (a,b,count)
        counts[a+'-'+b] = count
    assert counts['original-full'] > counts['original-roof'] > counts['original-small']
    print(folder.name, counts)
    (folder / 'pixels.json').write_text(json.dumps(counts,indent=2))


if __name__ == '__main__':
    for backend in ('webgpu','webgl2'):
        compare(Path('.lab/evidence') / sys.argv[1] / backend)
