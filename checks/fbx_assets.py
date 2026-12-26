"""Choose only the stated public FBX files. Preserve originals and reconstruct declared directories."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

samples = Path(".lab/samples")
out = Path(".lab/format")
out.mkdir(exist_ok=True)


def verified(path, digest):
    assert sha256(path.read_bytes()).hexdigest() == digest
    return ZipFile(path)


def keep(path, data):
    if not path.exists():
        with path.open("xb") as f:
            f.write(data)
    assert path.read_bytes() == data


with verified(samples/"vuena-cc0.zip", "2e28419c94c9ca1fd1479aa7bd37aec5a9a2aed6dbf8459de585cd88d48c2a72") as source:
    root = "free-low-poly-characters-cc0-2c7dcbfcbbc7ebd977e2713c8effc4a635acd363/"
    robot = "blocky_08_robot"
    keep(out/(robot+".glb"), source.read(root+"GLB/"+robot+".glb"))
    keep(out/(robot+".fbx"), source.read(root+"Unity/"+robot+".fbx"))
    for name, correct in (("Robot-set.zip", True), ("Robot.zip", False)):
        path = samples/name
        files = {}
        for part in ("blocky_palette.png", "blocky_palette_emissive.png", robot+".fbx"):
            # The actual Video.RelativeFilename is ..\..\out\tex\<texture>.png.
            folder = ("models/Unity/" if part.endswith(".fbx") else "out/tex/") if correct else "Robot/"
            files[folder+part] = source.read(root+"Unity/"+part)
        if not path.exists():
            with ZipFile(path, "x", ZIP_DEFLATED) as package:
                for key, data in files.items():
                    package.writestr(key, data)
        with ZipFile(path) as package:
            assert {n:package.read(n) for n in package.namelist()} == files

with verified(samples/"kenney_animated_retro.zip", "80ae3ad070e635fb492291614e8f5bff4fc13c53528159ec363b1b40c33804d5") as source:
    for group, name in (("Models", "character-medium"), ("Animations", "walk")):
        for suffix in ("fbx", "glb"):
            path = next(p for p in source.namelist() if group+"/" in p and p.endswith("/"+name+"."+suffix))
            keep(out/(name+"."+suffix), source.read(path))
