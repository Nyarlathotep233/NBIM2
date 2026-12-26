"""Public IFC4X3_ADD2 E.9 examples. Local conformance tests only; see docs/samples.md."""
from hashlib import sha256
from io import BytesIO
import json
import struct
from zipfile import ZipFile, ZIP_DEFLATED

import ifcopenshell
import numpy as np
from PIL import Image

from checks.samples import obtain, RAW, ROOT
from processor.ifc import convert
from processor.package import compile_package

SOURCE = RAW + ("buildingSMART/IFC4.x-specification-models/56660530270b5b4b778362719ba6db5ecc9846c1/"
                "models/tessellated-shape-with-style/")
DIGESTS = {
    "image": "eeec637c7c870c289460c5eec18995ec2c2d41af0c26382f32e453a58773c0a6",
    "blob": "a9984558b52629d8507f01a23aba1d62a84cc7257f8159ac4ae4ac06f71b20fd",
    "pixel": "522788afc44ba467730e2b8b521d4baa334df299598a6595ffd430c16a0f7e5e",
}
TEXTURE = "af1f55a5824f28fd01165fa372956a1a2eea99e73cf7ffc0cdbcfa15bcdd9c43"


def verify(src, image, target):
    m = ifcopenshell.open(str(src))
    body, = m.by_type("IfcTriangulatedFaceSet")
    tex, = m.by_type("IfcIndexedTriangleTextureMap")
    corners = np.asarray(body.CoordIndex)-1
    xyz = np.array(body.Coordinates.CoordList)[corners] * .0254
    normals = np.array(body.Normals)[corners]
    st = np.array(tex.TexCoords.TexCoordsList)[np.array(tex.TexCoordIndex)-1]
    st = st * [48, -48] + [0, 1]
    raw = (target/"geometry.glb").read_bytes()
    n, = struct.unpack_from("<I", raw, 12)
    doc = json.loads(raw[20:n+20])
    data = raw[28+n:]
    assert len(data) == doc["buffers"][0]["byteLength"]
    prim, = doc["meshes"][0]["primitives"]

    def view(ix):
        v = doc["bufferViews"][ix]
        return data[v["byteOffset"]:v["byteOffset"]+v["byteLength"]]

    def read(ix, columns):
        a = doc["accessors"][ix]
        dtype = {5125: "<u4", 5126: "<f4"}[a["componentType"]]
        return np.frombuffer(view(a["bufferView"]), dtype, count=columns*a["count"],
                             offset=a.get("byteOffset", 0)).reshape(-1, columns)

    mat = doc["materials"][prim["material"]]
    texture = doc["textures"][mat["pbrMetallicRoughness"]["baseColorTexture"]["index"]]
    png = doc["images"][texture["source"]]
    assert doc["samplers"][texture["sampler"]] == {"wrapS": 10497, "wrapT": 10497}
    assert Image.open(BytesIO(view(png["bufferView"]))).convert("RGBA").tobytes() == image
    attrs = prim["attributes"]
    faces = read(prim["indices"], 1).reshape(-1, 3)
    actual = read(attrs["POSITION"], 3)[faces]
    uv = read(attrs["TEXCOORD_0"], 2)[faces]
    vectors = read(attrs["NORMAL"], 3)[faces]
    assert actual.shape == xyz.shape == (64, 3, 3)
    errors = np.zeros(3)
    # Independent of the converter's numeric sort. Exhaustively match triangles,
    # then their corners; the closing edge has duplicated XYZ and separate UVs.
    seen = set()
    for i, points in enumerate(xyz):
        delta = np.linalg.norm(points[:, None] - actual[:, None], axis=-1)
        j, = np.flatnonzero((delta.min(axis=2) < 1.e-7).all(axis=1))
        assert j not in seen
        seen.add(j)
        order = delta[j].argmin(axis=1)
        assert len(set(order)) == 3
        errors = np.maximum(errors, [abs(actual[j, order]-points).max(),
                                     abs(vectors[j, order]-normals[i]).max(),
                                     abs(uv[j, order]-st[i]).max()])
    assert np.all(errors < [1.e-7, 1.e-6, 2.e-6]), errors
    return {"triangles": len(seen), "bytes": sha256(data).hexdigest(), "maxXYZNormalUV": errors.tolist()}


def run():
    inputs = {}
    for k, digest in DIGESTS.items():
        stem = f"tessellation-with-{k}-texture"
        inputs[k] = obtain("ifc-textures/"+stem+".ifc", SOURCE+stem+"/"+stem+".ifc", digest)
    png = obtain("ifc-textures/texture.png", SOURCE+"tessellation-with-image-texture/texture.png", TEXTURE)
    image = Image.open(png).convert("RGBA").tobytes()
    pack = png.with_name("boiler.ifczip")
    if not pack.exists():
        with ZipFile(pack, "x", ZIP_DEFLATED) as z:
            for f in (inputs["image"], png):
                z.write(f, "kit/"+f.name)
    out = ROOT / "evidence" / "ifc-texture-source"
    report = {}
    for k, src in inputs.items():
        folder = out/k
        folder.mkdir(parents=True, exist_ok=True)
        if k == "image":
            # The worker stores an archive under a fixed name independent of the upload name.
            archive = folder/"source.zip"
            archive.write_bytes(pack.read_bytes())
            compile_package(archive, folder, None)
        else:
            convert(src, folder)
        stats = json.loads((folder/"stats.json").read_bytes())
        assert (stats["productTypes"], stats["products"], stats["materials"]) == (1, 0, 1)
        report[k] = verify(src, image, folder)
    assert len({r["bytes"] for r in report.values()}) == 1
    # Even with texture.png right next to the IFC, standalone imports must not
    # dereference arbitrary files named in a user's model.
    stats = convert(inputs["image"], out/"missing")
    assert stats["embeddedTextures"] == 0 and stats["sourceTextures"] == 1
    (out/"report.json").write_text(json.dumps(report, indent=2))
    print(report)


if __name__ == "__main__":
    run()
