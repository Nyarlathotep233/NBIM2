"""Binary FBX → GLB adapter, run in a fresh, operator-provided Blender 5.0 process.

The native importer searches host paths even for embedded textures. Only feed it
a job-local copy rewritten by Blender's own binary codec. Never execute scripts
from an input or use an authored string as a path on the host.
"""
from contextlib import nullcontext
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.parse import quote
from zipfile import ZipFile

import bpy
from io_scene_fbx import encode_bin, parse_fbx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from processor.package import MissingResource, Package, image_type

TYPES = dict(B="bool", C="char", Z="int8", Y="int16", I="int32", L="int64", F="float32", D="float64",
             R="bytes", S="string", i="int32_array", l="int64_array", f="float32_array",
             d="float64_array", b="bool_array", c="byte_array")
FILES = {b"filename", b"relativefilename"}
HERE = Path.cwd()


def field(node, name):
    values = {n.props[0] for n in node.elems if n.id.lower() == name and n.props}
    if len(values) > 1:
        raise ValueError("Ambiguous FBX media")
    return next(iter(values), b"")


def stage_images(document, package):
    objects = next(n.elems for n in document.elems if n.id == b"Objects")
    sources = {n.props[0]: n for n in objects if n.id in (b"Video", b"Texture")}
    videos = {}
    for section in document.elems:
        if section.id != b"Connections":
            continue
        for edge in section.elems:
            if edge.id != b"C" or edge.props[0] != b"OO":
                continue
            src, dest = edge.props[1:3]
            if src in sources and dest in sources and sources[src].id == b"Video":
                if dest in videos and src != videos[dest]:
                    raise ValueError("Multiple FBX sources for one texture")
                videos[dest] = src
    paths = {}
    for key, node in sources.items():
        media = sources[videos[key]] if key in videos else node
        content = field(media, b"content")
        if not content:
            ref = field(media, b"relativefilename") or field(media, b"filename")
            if not ref:
                raise MissingResource
            # FBX uses native file names, not percent-encoded glTF URIs.
            relative = ref.decode("utf-8").replace("\\", "/")
            content = package.resource(quote(relative))
        ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[image_type(content)]
        path = HERE / (sha256(content).hexdigest() + ext)
        if not path.exists():
            with path.open("xb") as f:
                f.write(content)
        paths[id(node)] = path
    return paths


def rewrite(node, paths):
    # The normal file-texture path is supported, not 3ds Max OSL/shader
    # inputs which can supply an additional file name through properties.
    if node.id in (b"P", b"Property") and node.props:
        key = node.props[0].lower()
        if key.startswith(b"3dsmax|") and (b"osl" in key or key.endswith((b"|filename", b"|maxtexture"))):
            raise ValueError("Shader file inputs are not supported")
    result = encode_bin.FBXElem(node.id)
    for kind, value in zip(node.props_type, node.props, strict=True):
        getattr(result, "add_" + TYPES[chr(kind)])(value)
    path = paths.get(id(node))
    for child in node.elems:
        if child.id.lower() in FILES or path and child.id == b"Content":
            continue
        result.elems.append(rewrite(child, paths))
    if path:
        for key, value in ((b"FileName", str(path)), (b"RelativeFilename", path.name)):
            entry = encode_bin.FBXElem(key)
            entry.add_string(value.encode("utf-8"))
            result.elems.append(entry)
    return result


def prepare(source):
    zipped = source.suffix == ".zip"
    with ZipFile(source) if zipped else nullcontext() as archive:
        entry = next(n for n in archive.namelist() if n.lower().endswith(".fbx")) if zipped else source.name
        package = Package(archive, entry)
        if zipped:
            source = HERE / "input.fbx"
            source.write_bytes(package.read(entry))
        version = parse_fbx.parse_version(str(source))
        if not 7100 <= version < 8000:
            (HERE / "error").write_text("version")
            raise ValueError("Expected binary FBX 7.1 or newer")
        document, version = parse_fbx.parse(str(source))
        paths = stage_images(document, package)
    target = HERE / "model.fbx"
    with encode_bin.FBXElem.enable_multithreading_cm():
        output = rewrite(document, paths)
    encode_bin.write(str(target), output, version)
    return target, version


def convert(source, target):
    if bpy.app.version[:2] != (5, 0):
        (HERE / "error").write_text("blender")
        raise RuntimeError("Unverified converter version")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        path, version = prepare(source)
    except MissingResource:
        (HERE / "error").write_text("resource")
        raise
    if bpy.ops.wm.fbx_import(filepath=str(path), anim_offset=0.0) != {"FINISHED"}:
        raise ValueError("FBX import failed")
    if not any(mesh.polygons for mesh in bpy.data.meshes):
        (HERE / "error").write_text("geometry")
        raise ValueError("No FBX mesh")
    # Blender opens image headers lazily. size requests the source pixels.
    if any(not i.size[0] or not i.has_data for i in bpy.data.images):
        raise ValueError("FBX texture decoding failed")
    result = bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", export_extras=True,
                                       export_animations=True, export_animation_mode="ACTIONS")
    if result != {"FINISHED"}:
        raise ValueError("FBX export failed")
    (HERE / "conversion.json").write_text(json.dumps({
        "sourceFormat": f"FBX {version}", "converter": "Blender " + bpy.app.version_string,
        "actions": len(bpy.data.actions), "images": len(bpy.data.images)
    }))


if __name__ == "__main__":
    convert(*(Path(p) for p in sys.argv[sys.argv.index("--")+1:]))
