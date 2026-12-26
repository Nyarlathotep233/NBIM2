"""Independent IFC-world reference for the two real GNI model_5 disciplines."""
import json
import ifcopenshell
import ifcopenshell.geom as geom
import numpy as np

from checks.engineering import gni


def controls():
    files = [ifcopenshell.open(str(gni('model_5_' + suffix))) for suffix in ['arc', 'structure']]
    for kind in ('IfcSite', 'IfcProject'):
        keys = [{o.GlobalId for o in model.by_type(kind)} for model in files]
        assert keys[0] and keys[0] == keys[1]
    ids = [{o.GlobalId for o in model.by_type('IfcSlab') if o.Representation} for model in files]
    settings = geom.settings()
    settings.set('use-world-coords', True)
    out = {}
    for key in sorted(ids[0] & ids[1]):
        # Compare each file to itself, not the two slabs to one another.
        out[key] = []
        for model in files:
            shape = geom.create_shape(settings, model.by_guid(key))
            points = np.array(shape.geometry.verts).reshape((-1, 3))[:, [0, 2, 1]]
            points[:, 2] *= -1
            out[key].append(dict(min=points.min(axis=0).tolist(), max=points.max(axis=0).tolist()))
    assert len(out) == 2
    return out


if __name__ == '__main__':
    print(json.dumps(controls()))
