"""Prepare public glTF transport variants and verify that the packaged resources are unchanged."""
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

from processor.package import compile_package
from shutil import which

SAMPLES = Path(".lab/samples")
CHAIR = SAMPLES / "SheenChair"


def split(data):
    length = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20:20+length]), data[28+length:]


def prepare():
    archive = SAMPLES / "SheenChair.zip"
    if not archive.exists():
        with ZipFile(archive, "x", ZIP_DEFLATED) as z:
            for f in sorted(CHAIR.iterdir()):
                if f.suffix in (".png", ".gltf", ".bin"):
                    z.write(f, "座椅/" + f.name)
    embedded = SAMPLES / "AnimatedMorphCube.gltf"
    if not embedded.exists():
        doc, binary = split((SAMPLES / "AnimatedMorphCube.glb").read_bytes())
        buf = doc["buffers"][0]
        buf["uri"] = "data:application/octet-stream;base64," + b64encode(binary[:buf["byteLength"]]).decode()
        with embedded.open("x", encoding="utf8") as file:
            json.dump(doc, file)
    return archive, embedded


def verify(source, target):
    doc, binary = split(target)
    expected = json.loads((CHAIR / "SheenChair.gltf").read_bytes())
    for key in expected.keys() - {"buffers", "bufferViews", "images"}:
        assert expected[key] == doc[key], key
    assert doc["bufferViews"][:len(expected["bufferViews"])] == expected["bufferViews"]
    raw = (CHAIR / expected["buffers"][0]["uri"]).read_bytes()
    assert binary[:len(raw)] == raw
    for img, original in zip(doc["images"], expected["images"], strict=True):
        v = doc["bufferViews"][img["bufferView"]]
        assert v["buffer"] == 0 and img["mimeType"] == "image/png"
        start = v["byteOffset"]
        assert binary[start:start+v["byteLength"]] == (CHAIR / original["uri"]).read_bytes()
    print("Verified", len(raw), "binary bytes and", len(doc["images"]), "images;",
          sha256(source.read_bytes()).hexdigest(), "->", sha256(target).hexdigest())


if __name__ == "__main__":
    archive, embedded = prepare()
    if sys.argv[1:]:
        verify(archive, Path(sys.argv[1]).read_bytes())
    else:
        for file in (archive, embedded):
            with TemporaryDirectory(dir=".lab") as tmp:
                folder = Path(tmp)
                compile_package(file, folder, which("node"))
                result = (folder / "geometry.glb").read_bytes()
                if file == archive:
                    verify(file, result)
                else:
                    assert split(result) == split((SAMPLES / "AnimatedMorphCube.glb").read_bytes())
                print((folder / "stats.json").read_text())
