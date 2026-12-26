"""Reconcile authored 2D members, space boundary endpoints and material sequences."""
from pathlib import Path
import argparse
import json
from tempfile import TemporaryDirectory
from unittest import TestCase, main

import ifcopenshell
from ifcopenshell.api import document, library
from ifcopenshell.util.element import get_material

from processor.ifc import convert

samples = Path(".lab/samples")


def linked_copy(path):
    # Supplementary interoperability fixture, not a historical project:
    # assign two references with the official authoring API, leave the sample intact.
    model = ifcopenshell.open(str(samples / "Architectural.ifc"))
    info = document.add_information(model)
    info.Name = "Architectural IFC"
    doc = document.add_reference(model, information=info)
    doc.Location = "Architectural.ifc"
    doc.Identification = "Architectural"
    slab = model.by_guid("12UVOn4wvAJPMUExKdZLb8")
    document.assign_document(model, products=[slab], document=doc)
    catalog = library.add_library(model, name="NBIM2 <IFC> & source")
    ref = library.add_reference(model, library=catalog)
    ref.Name = "Slabs"
    library.assign_reference(model, products=model.by_type("IfcSlab"), reference=ref)
    with path.open("x", encoding="utf8") as output:
        output.write(model.to_string())


class SourceRecords(TestCase):
    def test_duplex(self):
        path = samples / "Duplex.ifc"
        with TemporaryDirectory(dir=".lab") as tmp:
            convert(path, Path(tmp))
            index = json.loads((Path(tmp) / "objects.json").read_bytes())
        m = ifcopenshell.open(str(path))
        sources = index["sourceRecords"]
        view = next(v for v in sources if v.get("identifier") == "Plan")
        plan = {o.GlobalId for o in m.by_type("IfcProduct") if o.Representation
                and any(rep.RepresentationIdentifier == "Plan" for rep in o.Representation.Representations)}
        self.assertEqual(len(plan), 68)
        self.assertEqual(sorted(plan), view["members"])
        self.assertEqual(sorted(plan), sorted(line["globalId"] for line in view["drawings"]))
        self.assertEqual(sum(len(line["edges"])//2 for line in view["drawings"]), 868)
        layers = [s for s in sources if s["item"]["ifcType"] == "IfcMaterialLayerSetUsage"]
        self.assertEqual(len(layers), 91)
        for record in layers:
            for guid in record["members"]:
                usage = get_material(m.by_guid(guid), should_inherit=False)
                self.assertEqual(usage.id(), record["item"]["stepId"])
                parts = [(l.Material.Name if l.Material else None, l.LayerThickness)
                         for l in usage.ForLayerSet.MaterialLayers]
                exported = [(x["material"]["attributes"]["Name"] if "material" in x else None,
                             x["item"]["attributes"]["LayerThickness"]) for x in record["parts"][1:]]
                self.assertEqual(parts, exported)
                self.assertTrue(all(x["item"]["units"]["LayerThickness"] == "m" for x in record["parts"][1:]))
        boundaries = [(v["item"]["globalId"], item["item"]["globalId"], item.get("related"))
                      for v in sources if v["kind"] == "boundary" for item in v["parts"]]
        real = [(b.RelatingSpace.GlobalId, b.GlobalId, b.RelatedBuildingElement.GlobalId if b.RelatedBuildingElement else None)
                for b in m.by_type("IfcRelSpaceBoundary")]
        self.assertCountEqual(real, boundaries)

    def test_annotations(self):
        with TemporaryDirectory(dir=".lab") as tmp:
            path = Path(tmp) / "linked.ifc"
            linked_copy(path)
            convert(path, Path(tmp))
            entries = json.loads((Path(tmp) / "objects.json").read_bytes())["sourceRecords"]
        link = next(r for r in entries if r["item"]["ifcType"] == "IfcDocumentReference")
        self.assertEqual(link["members"], ["12UVOn4wvAJPMUExKdZLb8"])
        self.assertEqual(link["item"]["attributes"]["Location"], "Architectural.ifc")
        self.assertEqual(len(next(r for r in entries if r["kind"] == "library")["members"]), 3)


if __name__ == "__main__":
    options = argparse.ArgumentParser()
    options.add_argument("--fixture", type=Path)
    args = options.parse_args()
    if args.fixture:
        path = args.fixture.resolve()
        if not path.is_relative_to(Path(".lab/evidence").resolve()):
            raise ValueError("Use an isolated evidence folder")
        path.parent.mkdir(exist_ok=True, parents=True)
        linked_copy(path)
    else:
        main()
