"""Extract straight, rectangular columns from the MIT DigitalHub office model.

Only derive verification inputs. This neither imports an IFC into a drawing
nor assigns source IDs to new scene objects.
"""
import json
from collections import defaultdict

import ifcopenshell
from ifcopenshell.util.placement import get_axis2placement, get_local_placement, get_mappeditem_transformation
from ifcopenshell.util.unit import calculate_unit_scale
import numpy as np


def fixture():
    model = ifcopenshell.open('.lab/samples/DigitalHub2.ifc')
    scale = calculate_unit_scale(model)
    groups = defaultdict(list)
    for column in model.by_type('IfcColumn'):
        body, = (rep for rep in column.Representation.Representations if rep.RepresentationIdentifier == 'Body')
        item, = body.Items
        frame = get_local_placement(column.ObjectPlacement)
        if item.is_a('IfcMappedItem'):
            frame = frame @ get_mappeditem_transformation(item)
            item, = item.MappingSource.MappedRepresentation.Items
        assert item.is_a('IfcExtrudedAreaSolid') and item.ExtrudedDirection.DirectionRatios == (0., 0., 1.)
        frame = frame @ get_axis2placement(item.Position)
        assert np.allclose(frame[:3, 2], [0, 0, 1])
        ring = np.array(item.SweptArea.OuterCurve.Points.CoordList)
        assert len(ring) == 5 and np.allclose(ring[0], ring[-1])
        profile = ring[:-1] @ frame[:2, :2].T * scale
        assert np.allclose(profile.mean(axis=0), 0)
        # Fixture groups only identical sections (to 1 nm).
        key = tuple(map(tuple, profile.round(9)))
        x, y, z = frame[:3, 3] * scale
        top = z + item.Depth*scale
        groups[key].append(dict(source=column.GlobalId, bottom=[x, z, -y], top=[x, top, -y]))
    data = [{'vertices': k, 'rows': rows} for k, rows in groups.items()]
    assert sorted(len(g['rows']) for g in data) == [30, 32]
    return data


if __name__ == '__main__':
    print(json.dumps(fixture()))
