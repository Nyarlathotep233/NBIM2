"""Package an immutable, standalone GLB with its open object index, without rewriting the BIN chunk."""
from io import BytesIO
import json
import struct


def pack_asset(geometry, model, index):
    return b"".join(stream_asset(BytesIO(geometry), model, BytesIO(index)))


def read_document(geometry):
    total = geometry.seek(0, 2)
    geometry.seek(0)
    magic, version, length, size, kind = struct.unpack("<4sIII4s", geometry.read(20))
    if (magic, version, length, kind) != (b"glTF", 2, total, b"JSON"):
        raise ValueError("Expected glTF 2.0 with a JSON chunk")
    return json.loads(geometry.read(size)), total - size


def editable_nodes(geometry, nodes):
    """The structure index is in source node order, including nodes outside the active scene."""
    doc, _ = read_document(geometry)
    if not doc.get("nodes") or not doc.get("scenes"):
        return {"meshes": set(), "lights": {}}
    skinned = {n["mesh"] for n in doc["nodes"] if "mesh" in n and "skin" in n}
    todo = list(doc["scenes"][doc.get("scene", 0)].get("nodes", []))
    editable = set()
    lamps = {}
    while todo:
        at = todo.pop()
        node = doc["nodes"][at]
        todo.extend(node.get("children", []))
        link = node.get("extensions", {}).get("KHR_lights_punctual")
        if link:
            lamps[nodes[at]["id"]] = doc["extensions"]["KHR_lights_punctual"]["lights"][link["light"]]["type"]
        if ("mesh" not in node or node["mesh"] in skinned or
                "EXT_mesh_gpu_instancing" in node.get("extensions", {})):
            continue
        parts = [p for p in doc["meshes"][node["mesh"]]["primitives"] if p.get("mode", 4) in (4, 5, 6)]
        if parts and not any(p.get("targets") for p in parts):
            editable.add(nodes[at]["id"])
    return {"meshes": editable, "lights": lamps}


def stream_asset(geometry, model, index):
    """Keep the large binary chunk out of the web worker's heap."""
    with geometry, index:
        doc, remaining = read_document(geometry)
        yield header(doc, json.load(index), model, remaining)
        while chunk := geometry.read(1024 * 1024):
            yield chunk


def header(gltf, index, model, remaining):
    gltf.setdefault("extras", {})["nbim2"] = {
        "format": "nbim2.asset/1", "model": model, "index": index
    }
    chunk = json.dumps(gltf, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    chunk += b" " * (-len(chunk) % 4)
    return struct.pack("<4sIII4s", b"glTF", 2, remaining + len(chunk), len(chunk), b"JSON") + chunk
