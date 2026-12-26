"""Extract a small reproducible subset of the public GNI architecture model."""
import json
from pathlib import Path
import struct
import ifcopenshell as ifc
from ifcopenshell import geom, ifcopenshell_wrapper
import numpy as np

from checks.engineering import gni
from processor.ifc import accessor, convert

folder = Path(".lab/evidence/ifc-grid-source")


def subset():
    folder.mkdir(parents=True, exist_ok=True)
    model = ifc.open(str(gni("model_1_arc")))
    test = ifc.file(schema=model.schema)
    for kind, limit in (("IfcProject", 1), ("IfcGrid", 2), ("IfcColumn", 4), ("IfcSlab", 1)):
        items = [o for o in model.by_type(kind) if kind == "IfcProject" or o.Representation]
        for obj in items[:limit]:
            test.add(obj)
        if kind == "IfcGrid":
            test.write(str(folder / "axes.ifc"))
    # Forward dependencies only, not a project tree or property transfer test.
    test.write(str(folder / "subset.ifc"))


def check(name):
    out = folder / name
    source = folder / (name + ".ifc")
    stats = convert(source, out)
    assert stats["representedNotEmitted"] == 0
    assert stats["gridSegments"] == 18
    model = ifc.open(str(source))
    b = (out / "geometry.glb").read_bytes()
    end = 20 + struct.unpack_from("<I", b, 12)[0]
    doc = json.loads(b[20:end])
    buf = b[end:]
    settings = geom.settings()
    settings.set("dimensionality", ifcopenshell_wrapper.CURVES)
    settings.set("use-world-coords", True)
    checks = {}
    for node in doc["nodes"]:
        guid = node["extras"]["ifcGlobalId"]
        grid = model.by_guid(guid)
        if not grid.is_a("IfcGrid"):
            continue
        native = geom.create_shape(settings, grid)
        vertices = np.array(native.geometry.verts).reshape(-1, 3)
        points = vertices[list(native.geometry.edges)]
        expected = np.stack([points[:, 0], points[:, 2], -points[:, 1]], axis=1)
        matrix = np.array(node["matrix"]).reshape(4, 4).T
        actual = []
        for p in doc["meshes"][node["mesh"]]["primitives"]:
            assert p["mode"] == 1
            pos = accessor(doc, buf, p["attributes"]["POSITION"])
            ends = pos[accessor(doc, buf, p["indices"]).reshape(-1)]
            actual.extend(ends @ matrix[:3, :3].T + matrix[:3, 3])
        error = np.linalg.norm(np.array(actual) - expected, axis=1)
        assert np.max(error) < 0.000001, error
        checks[guid] = {"count": len(actual), "maxErrorMetres": float(np.max(error)),
                        "height": sorted(set(float(y) for y in points[:, 2]))}
    assert len(checks) == 2
    print(name, stats["triangles"], checks)
    (out / "report.json").write_text(json.dumps({"stats": stats, "coordinates": checks}, indent=2))


if __name__ == "__main__":
    if not all((folder / (name + ".ifc")).exists() for name in ("axes", "subset")):
        subset()
    for name in ("axes", "subset"):
        check(name)
