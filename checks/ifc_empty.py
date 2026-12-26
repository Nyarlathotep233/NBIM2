"""A zero-result IFC solid is not a mesh or a missing source identity."""
from pathlib import Path
import json
import tempfile
from unittest import TestCase

import ifcopenshell

from processor.ifc import convert, link_glb, SurfaceMaps


class EmptySolidTest(TestCase):
    def test_subtract_self(self):
        # Derive a geometry edge case from the public buildingSMART IFC.
        model = ifcopenshell.open(".lab/samples/Architectural.ifc")
        space = model.by_type("IfcSpace")[0]
        rep = space.Representation.Representations[0]
        solid = rep.Items[0]
        rep.Items = [model.createIfcBooleanResult("DIFFERENCE", solid, solid)]
        rep.RepresentationType = "CSG"
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp, "difference.ifc")
            model.write(str(source))
            result = Path(temp, "out")
            stats = convert(source, result)
            output = json.loads((result / "objects.json").read_bytes())
            record = next(o for o in output["objects"] if o["globalId"] == space.GlobalId)
            self.assertEqual(record["attributes"]["Name"], space.Name)
            self.assertFalse(record["geometry"])
            self.assertEqual(record["representation"], {"items": 1})
            self.assertEqual(output["representedNotEmitted"], [space.GlobalId])
            self.assertEqual(stats["withGeometry"], 13)
            self.assertEqual(stats["nodes"], 13)
            with self.assertRaisesRegex(ValueError, "source links"):
                link_glb((result / "geometry.glb").read_bytes(), [space.GlobalId], {},
                         SurfaceMaps(model, output["metresPerSourceLengthUnit"], None))
