"""Publish an immutable Cesium .3dtiles (SQLite) from an explicit tile tree.

Only the operator can point at a directory. The web importer reads a ZIP in
place: it never extracts user paths or opens a user-supplied SQLite file.
"""
from contextlib import closing, nullcontext
from gzip import GzipFile
from hashlib import file_digest, sha256
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from io import BytesIO
import json
from pathlib import Path
import posixpath
import sqlite3
import struct
import sys
from time import perf_counter
from urllib.parse import quote, unquote, urlsplit
from zipfile import ZipFile
import zlib


def resolve(parent, uri):
    parts = urlsplit(uri)
    path = unquote(parts.path, errors="strict")
    if (not path or parts.scheme or parts.netloc or parts.query or parts.fragment or
            path.startswith("/") or any(c in path for c in (":", "\\", "\x00"))):
        raise ValueError("Tile content must be a local path")
    key = posixpath.normpath(posixpath.join(posixpath.dirname(parent), path))
    if key in (".", "..") or key.startswith("../"):
        raise ValueError("Tile reference escapes package")
    return key


def contents(doc):
    todo = [doc["root"]]
    while todo:
        tile = todo.pop()
        if "implicitTiling" in tile or "3DTILES_implicit_tiling" in tile.get("extensions", {}):
            raise ValueError("Implicit tiling is not supported in this importer")
        todo.extend(tile.get("children", []))
        if "3DTILES_multiple_contents" in tile.get("extensions", {}):
            raise ValueError("Use 3D Tiles 1.1 contents instead of the draft extension")
        if "contents" in tile:
            if doc["asset"]["version"] != "1.1" or "content" in tile or not tile["contents"]:
                raise ValueError("Invalid multiple contents")
            for ref in tile["contents"]:
                if not ref["uri"].lower().endswith((".b3dm", ".glb", ".i3dm")):
                    raise ValueError("Multiple contents require self-contained models")
                yield ref["uri"]
        if "content" in tile:
            ref = tile["content"]
            yield ref["uri"] if "uri" in ref else ref["url"]


def instances(data, json_size, binary_size):
    if struct.unpack_from("<I", data, 28)[0] != 1:
        raise ValueError("I3DM must embed its GLB")
    # The loader allocates an instance matrix for every position. Validate
    # the supplied count against the actual table before allocating in JS.
    table = json.loads(data[32:32+json_size])
    count = table["INSTANCES_LENGTH"]
    if type(count) is not int or count <= 0 or ("POSITION" in table) == ("POSITION_QUANTIZED" in table):
        raise ValueError("Invalid I3DM positions")
    widths = {"POSITION": 12, "POSITION_QUANTIZED": 6, "NORMAL_UP": 12, "NORMAL_RIGHT": 12,
              "NORMAL_UP_OCT32P": 4, "NORMAL_RIGHT_OCT32P": 4, "SCALE": 4, "SCALE_NON_UNIFORM": 12}
    if "BATCH_ID" in table:
        kind = table["BATCH_ID"].get("componentType", "UNSIGNED_SHORT")
        widths["BATCH_ID"] = {"UNSIGNED_BYTE": 1, "UNSIGNED_SHORT": 2, "UNSIGNED_INT": 4}[kind]
    for field, width in widths.items():
        if field in table:
            offset = table[field]["byteOffset"]
            alignment = width if field == "BATCH_ID" else 2 if field.endswith(("_QUANTIZED", "_OCT32P")) else 4
            if (type(offset) is not int or offset < 0 or (json_size + offset) % alignment
                    or offset + count * width > binary_size):
                raise ValueError("I3DM attribute outside feature table")
    if "POSITION_QUANTIZED" in table and not {"QUANTIZED_VOLUME_SCALE", "QUANTIZED_VOLUME_OFFSET"} <= table.keys():
        raise ValueError("Incomplete I3DM quantization")
    return count


def check_binary(key, data):
    expected = {".b3dm": b"b3dm", ".i3dm": b"i3dm", ".glb": b"glTF"}[posixpath.splitext(key)[1].lower()]
    magic, version, length = struct.unpack_from("<4sII", data)
    if magic != expected or length != len(data):
        raise ValueError("Invalid tile header")
    count = 0
    if magic in (b"b3dm", b"i3dm"):
        if version != 1:
            raise ValueError("Unsupported tile version")
        sizes = struct.unpack_from("<IIII", data, 12)
        start = 28 + sum(sizes)
        if magic == b"i3dm":
            start += 4
            count = instances(data, *sizes[:2])
        data = memoryview(data)[start:]
    magic, version, length, size, kind = struct.unpack_from("<4sIII4s", data)
    if magic != b"glTF" or version != 2 or kind != b"JSON" or length > len(data) or size > length - 20:
        raise ValueError("Invalid embedded GLB")
    gltf = json.loads(bytes(data[20:20+size]))
    if count:
        meshes = gltf["meshes"]
        draws = sum(len(meshes[node["mesh"]]["primitives"]) for node in gltf["nodes"] if "mesh" in node)
        if count * draws * 64 > 256 * 1024**2:
            raise ValueError("I3DM matrices exceed the tile memory budget")
    for field in ("buffers", "images"):
        for value in gltf.get(field, []):
            if "uri" in value and not value["uri"].startswith("data:"):
                raise ValueError("Tile glTF must be self-contained")


def compile_tiles(source, folder, fetch=None):
    start = perf_counter()
    zipped = source.suffix.lower() == ".zip"
    root = source.parent.resolve(strict=True)
    with source.open("rb") as raw:
        digest = file_digest(raw, "sha256").hexdigest()
    package = folder / "content.3dtiles"
    if package.exists():
        raise FileExistsError("Refuse to replace an existing publication")
    stats = {"kind": "tiles", "sourceBytes": source.stat().st_size, "bytes": 0, "json": 0, "b3dm": 0, "i3dm": 0, "glb": 0}
    entry = "tileset.json"
    with (ZipFile(source) if zipped else nullcontext()) as archive, closing(sqlite3.connect(package)) as conn:
        if archive:
            names = archive.namelist()
            if len(set(names)) != len(names):
                raise ValueError("Ambiguous ZIP entries")

        def read(key):
            limit = min(256 * 1024**2, 16 * 1024**3 - stats["bytes"])
            if fetch and key != entry:
                return fetch(key, limit)
            if archive:
                info = archive.getinfo(key)
                if info.file_size > limit:
                    raise ValueError("Expanded tile package exceeds local processing budget")
                return archive.read(info)
            target = source if key == entry else (root / key).resolve(strict=True)
            if not target.is_relative_to(root) or not target.is_file():
                raise ValueError("Tile not in approved directory")
            return target.read_bytes()

        conn.execute("CREATE TABLE media (key TEXT PRIMARY KEY, content BLOB)")
        queued = [(entry, False)]
        schemas = set()
        seen = set()
        ancestors = set()
        with conn:
            while queued:
                key, leaving = queued.pop()
                if leaving:
                    ancestors.remove(key)
                    continue
                if key in ancestors:
                    raise ValueError("Circular external tileset reference")
                if key in seen:
                    continue
                seen.add(key)
                ext = posixpath.splitext(key)[1].lower()[1:]
                if ext not in ("json", "b3dm", "i3dm", "glb"):
                    raise ValueError("Unsupported tile content format")
                data = read(key)
                if ext == "json":
                    doc = json.loads(data)
                    if "schemaUri" in doc:
                        schema = resolve(key, doc["schemaUri"])
                        if not schema.lower().endswith(".json"):
                            raise ValueError("The metadata schema must be a JSON file")
                        schemas.add(schema)
                    if doc["asset"]["version"] not in ("1.0", "1.1"):
                        raise ValueError("This tileset version is not supported")
                    if key == entry:
                        if not zipped and sha256(data).hexdigest() != digest:
                            raise ValueError("Entry changed during processing")
                        node = doc["root"]
                        stats.update(schema="3D Tiles " + doc["asset"]["version"],
                                     bounds=node["boundingVolume"])
                        if "transform" in node:
                            stats["transform"] = node["transform"]
                    ancestors.add(key)
                    queued.append((key, True))
                    for uri in contents(doc):
                        queued.append((resolve(key, uri), False))
                else:
                    check_binary(key, data)
                conn.execute("INSERT INTO media VALUES (?,?)", (key, data))
                stats[ext] += 1
                stats["bytes"] += len(data)
            for key in sorted(schemas):
                if key in seen:
                    raise ValueError("The metadata schema cannot be a tileset")
                data = read(key)
                if not isinstance(json.loads(data), dict):
                    raise ValueError("Invalid metadata schema")
                conn.execute("INSERT INTO media VALUES (?,?)", (key, data))
                stats["json"] += 1
                stats["bytes"] += len(data)
    if not stats["b3dm"] and not stats["i3dm"] and not stats["glb"]:
        raise ValueError("No geometric tile content")
    meta = {"sourceSHA256": digest, "entry": entry}
    sidecar = folder / "tiles.json"
    sidecar.write_text(json.dumps(meta), encoding="utf-8")
    stats.update(geometryBytes=package.stat().st_size, indexBytes=sidecar.stat().st_size,
                 seconds=round(perf_counter() - start, 3))
    (folder / "stats.json").write_text(json.dumps(stats, allow_nan=False), encoding="utf-8")
    return stats


class Unavailable(Exception):
    pass


def snapshot(address, source, folder):
    # The worker supplies one operator-registered, credential-free endpoint.
    # Never follow a redirect, honor proxies or resolve a child as a new URL.
    url = urlsplit(address)
    if not (url.scheme == "https" or url.scheme == "http" and url.hostname == "127.0.0.1"):
        raise ValueError("Unsupported tile service")
    connection = HTTPSConnection if url.scheme == "https" else HTTPConnection
    base = url.path[:url.path.rindex("/") + 1]
    with closing(connection(url.hostname, url.port, timeout=15)) as conn:
        def fetch(key, limit):
            # resolve() has already normalized decoded relative references.
            # Disallow deferred decoding by the remote server.
            if key and ("%" in key or any(ord(c) < 32 for c in key)):
                raise ValueError("Invalid encoded tile path")
            target = base + quote(key) if key else url.path
            if limit <= 0:
                raise ValueError("Tile package exceeds local processing budget")
            try:
                conn.request("GET", target, headers={"Accept-Encoding": "gzip"})
                with conn.getresponse() as response:
                    if response.status != 200:
                        raise Unavailable
                    expected = response.length
                    data = response.read(limit + 1)
                    if len(data) > limit:
                        raise ValueError("Tile exceeds local processing budget")
                    if expected is not None and expected != len(data):
                        raise Unavailable
                    encoding = response.headers.get("Content-Encoding", "identity").lower()
                    if encoding == "gzip":
                        with GzipFile(fileobj=BytesIO(data)) as stream:
                            data = stream.read(limit + 1)
                    elif encoding != "identity":
                        raise Unavailable
                    if len(data) > limit:
                        raise ValueError("Expanded tile exceeds local processing budget")
                    return data
            except (OSError, HTTPException, EOFError, zlib.error) as e:
                raise Unavailable from e

        data = fetch(None, 256 * 1024**2)
        with source.open("xb") as f:
            f.write(data)
        compile_tiles(source, folder, fetch)


def tile_contents(package):
    with closing(sqlite3.connect(package.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        yield from db.execute("SELECT key, content FROM media")


def read_tiles(package, keys):
    with closing(sqlite3.connect(package.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        for key in keys:
            row = db.execute("SELECT content FROM media WHERE key = ?", (key,)).fetchone()
            yield row[0] if row else None


def read_tile(package, key):
    with closing(read_tiles(package, (key,))) as rows:
        return next(rows)


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[3] == "--service":
        try:
            snapshot(sys.argv[4], Path(sys.argv[1]), Path(sys.argv[2]))
        except Unavailable:
            sys.exit(8)
    else:
        compile_tiles(Path(sys.argv[1]), Path(sys.argv[2]))
