"""Resolve package-local model resources in the worker. No extraction or network I/O."""
from base64 import b64decode, b64encode
import json
import os
from pathlib import Path
import posixpath
from shutil import copyfileobj
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter
from zipfile import ZipFile

if __name__ == "__main__":
    # -I omits the script directory, never import from the upload directory.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from tileset import compile_tiles, resolve
else:
    from .tileset import compile_tiles, resolve


class MissingResource(ValueError):
    pass


class Package:
    def __init__(self, archive, entry):
        self.archive = archive
        self.entry = entry
        self.remaining = 1024**3

    def read(self, key):
        if not self.archive:
            raise MissingResource
        try:
            info = self.archive.getinfo(key)
        except KeyError as exc:
            raise MissingResource from exc
        self.remaining -= info.file_size
        if self.remaining < 0 or info.is_dir():
            raise ValueError("Invalid or oversized resource")
        return self.archive.read(info)

    def resource(self, uri):
        try:
            path = resolve(self.entry, uri)
        except ValueError as exc:
            raise MissingResource from exc
        return self.read(path)


def image_type(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"\xabKTX 20\xbb\r\n\x1a\n"):
        return "image/ktx2"
    raise ValueError("Unsupported glTF image")


def pack_gltf(raw, package, target):
    """Preserve object indices, extras, extensions, and all authored binary ranges."""
    doc = json.loads(raw)
    buffers = doc.get("buffers", [])
    binary = bytearray()
    for n, buffer in enumerate(buffers):
        uri = buffer.get("uri")
        if uri is None and n:
            # E.g. an EXT_meshopt_compression fallback placeholder.
            continue
        if uri.startswith("data:"):
            if n:
                continue
            mime, data = uri.split(",", 1)
            if mime not in ("data:application/octet-stream;base64", "data:application/gltf-buffer;base64"):
                raise ValueError("Invalid glTF buffer URI")
            data = b64decode(data, validate=True)
        else:
            data = package.resource(uri)
        if len(data) < buffer["byteLength"]:
            raise ValueError("Truncated glTF buffer")
        if n:
            # Retain the additional buffer number, including extension-specific references.
            buffer["uri"] = "data:application/octet-stream;base64," + b64encode(data).decode("ascii")
        else:
            del buffer["uri"]
            binary.extend(data[:buffer["byteLength"]])
    for image in doc.get("images", []):
        uri = image.get("uri")
        if uri is None or uri.startswith("data:"):
            continue
        data = package.resource(uri)
        mime = image_type(data)
        if image.get("mimeType", mime) != mime or "bufferView" in image:
            raise ValueError("Conflicting glTF image metadata")
        binary.extend(b"\0" * (-len(binary) % 4))
        views = doc.setdefault("bufferViews", [])
        del image["uri"]
        image.update(mimeType=mime, bufferView=len(views))
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        binary.extend(data)
    if binary:
        if not buffers:
            doc["buffers"] = buffers = [{}]
        buffers[0]["byteLength"] = len(binary)
    chunk = json.dumps(doc, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    chunk += b" " * (-len(chunk) % 4)
    binary.extend(b"\0" * (-len(binary) % 4))
    total = 20 + len(chunk) + (8 + len(binary) if binary else 0)
    with target.open("xb") as output:
        output.write(struct.pack("<4sIII4s", b"glTF", 2, total, len(chunk), b"JSON"))
        output.write(chunk)
        if binary:
            output.write(struct.pack("<I4s", len(binary), b"BIN\0"))
            output.write(binary)


def convert_fbx(source, target):
    executable = Path(os.environ.get("NBIM2_BLENDER", ""))
    if not executable.is_absolute() or not executable.is_file():
        sys.exit(4)
    with TemporaryDirectory(dir=target.parent) as work:
        env = {**os.environ, "TEMP": work, "TMP": work, "TMPDIR": work,
               "BLENDER_USER_CONFIG": str(Path(work) / "config"),
               "BLENDER_USER_SCRIPTS": str(Path(work) / "scripts"),
               "BLENDER_USER_EXTENSIONS": str(Path(work) / "extensions")}
        result = subprocess.run([str(executable), "-b", "--factory-startup", "--offline-mode",
                                 "--disable-autoexec", "-noaudio", "--python-exit-code", "1",
                                 "--python", str(Path(__file__).with_name("fbx.py")),
                                 "--", str(source.resolve()), str(target.resolve())], cwd=work, env=env)
        if result.returncode:
            marker = Path(work) / "error"
            if marker.exists():
                sys.exit({"resource": 3, "blender": 4, "version": 5, "geometry": 6}[marker.read_text()])
            result.check_returncode()
        return json.loads((Path(work) / "conversion.json").read_bytes())


def compile_package(source, folder, node):
    start = perf_counter()
    target = folder / "geometry.glb"
    fbx = source.suffix == ".fbx"
    if source.suffix == ".zip":
        with ZipFile(source) as archive:
            names = archive.namelist()
            if "tileset.json" in names:
                return compile_tiles(source, folder)
            entries = [name for name in names if name.lower().endswith((".gltf", ".fbx", ".ifc"))]
            if len(entries) != 1 or len(names) != len(set(names)):
                raise ValueError("Expected one unambiguous model in package")
            entry = entries[0]
            if entry != posixpath.normpath(entry) or entry.startswith(("/", "../")) or "\\" in entry:
                raise ValueError("Invalid model location")
            if entry.lower().endswith(".ifc"):
                if __package__:
                    from .ifc import convert
                else:
                    from ifc import convert
                package = Package(archive, entry)
                if archive.getinfo(entry).file_size > package.remaining:
                    raise ValueError("Oversized IFC entry")
                # Only materialize the STEP file under our own name. No archive
                # path, texture URI or external address reaches the filesystem.
                with TemporaryDirectory(dir=folder) as temp:
                    path = Path(temp) / "input.ifc"
                    with archive.open(entry) as data, path.open("xb") as f:
                        copyfileobj(data, f, 1024*1024)
                    return convert(path, folder, archive=source, resource=package.resource)
            fbx = entry.lower().endswith(".fbx")
            if not fbx:
                package = Package(archive, entry)
                pack_gltf(package.read(entry), package, target)
    elif not fbx:
        pack_gltf(source.read_bytes(), Package(None, source.name), target)
    if not node:
        sys.exit(7)
    if target.exists() and fbx:
        raise FileExistsError("Refuse to replace an existing model")
    conversion = convert_fbx(source, target) if fbx else {"sourceFormat": "glTF"}
    subprocess.run([node, str(Path(__file__).with_name("gltf.mjs")), str(target), str(folder), str(source)],
                   check=True)
    path = folder / "stats.json"
    stats = json.loads(path.read_bytes())
    stats.update(sourceFormat=conversion["sourceFormat"], seconds=round(perf_counter() - start, 3))
    if fbx:
        stats["converter"] = conversion["converter"]
        stats["inputActions"] = conversion["actions"]
        stats["inputImages"] = conversion["images"]
    path.write_text(json.dumps(stats, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    try:
        compile_package(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
    except MissingResource:
        sys.exit(3)
