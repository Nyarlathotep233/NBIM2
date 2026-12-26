"""Reconcile exported CAD layer links against a forward IFC traversal."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import struct
import tempfile

import ifcopenshell
from ifcopenshell.util.element import get_layers

from processor.ifc import convert


def check(name, asset=None):
    path = Path(".lab/samples", name + ".ifc")
    if asset:
        with asset.open("rb") as glb:
            magic, version, total, size, kind = struct.unpack("<4sIII4s", glb.read(20))
            assert (magic, version, total, kind) == (b"glTF", 2, asset.stat().st_size, b"JSON")
            package = json.loads(glb.read(size))["extras"]["nbim2"]
        assert package["format"] == "nbim2.asset/1"
        data = package["index"]
    else:
        with tempfile.TemporaryDirectory() as temp:
            convert(path, Path(temp))
            data = json.loads(Path(temp, "objects.json").read_bytes())
    model = ifcopenshell.open(str(path))
    products = {o["globalId"] for o in data["objects"] if o["ifcType"] != "IfcProject"}
    groups = data["presentationLayers"]
    assert len(groups) == len(model.by_type("IfcPresentationLayerAssignment"))
    lookup = defaultdict(set)
    for group in groups:
        layer = model.by_id(group["stepId"])
        assert layer.is_a() == group["ifcType"]
        assert group["attributes"]["Name"] == layer.Name
        assert [i.id() for i in layer.AssignedItems] == group["assignedItems"]
        assert len(group["members"]) == len(set(group["members"]))
        for key in group["members"]:
            assert key in products
            lookup[key].add(layer.id())
    for product in model.by_type("IfcProduct"):
        assert {l.id() for l in get_layers(model, product)} == lookup[product.GlobalId]
    print(name, model.schema, "layers, products, assignments", len(groups),
          sum(bool(layers) for layers in lookup.values()), sum(len(g["assignedItems"]) for g in groups), flush=True)


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--source", help="IFC name relative to .lab/samples, without extension")
    args.add_argument("--asset", type=Path, help="Check the downloaded GLB instead of converting again")
    opts = args.parse_args()
    if opts.asset and not opts.source:
        args.error("--asset requires --source")
    for name in (opts.source,) if opts.source else ("Architectural", "DigitalHub1", "DigitalHub2", "DigitalHubVent", "Duplex"):
        check(name, opts.asset)
