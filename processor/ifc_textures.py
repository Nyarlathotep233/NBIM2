"""Carry source IFC indexed diffuse maps into the native writer's open GLB.

The tessellator may reorder or reverse triangles. Its item ids establish ownership;
local corner positions within that item establish correspondence, not vertex order.
"""
from collections import defaultdict
from io import BytesIO
import struct
import warnings

import numpy as np
from PIL import Image


def pixels(texture, resource):
    if texture.is_a("IfcPixelTexture"):
        w, h, n = texture.Width, texture.Height, texture.ColourComponents
        if n not in (1, 2, 3, 4) or w*h > Image.MAX_IMAGE_PIXELS or len(texture.Pixel) != w*h:
            raise ValueError("Invalid pixel texture")
        raw = b"".join(int(v, 2).to_bytes(n, "big") for v in texture.Pixel if len(v) == 8*n)
        # IFC pixel arrays begin at the lower left; PNG scans top to bottom.
        mode = ("L", "LA", "RGB", "RGBA")[n-1]
        return Image.frombytes(mode, (w, h), raw, "raw", mode, 0, -1).convert("RGBA")
    if texture.is_a("IfcBlobTexture"):
        bits = texture.RasterCode
        if len(bits) % 8:
            raise ValueError("Incomplete image bytes")
        data = int(bits, 2).to_bytes(len(bits)//8, "big")
    elif resource and texture.is_a("IfcImageTexture"):
        data = resource(texture.URLReference)
    else:
        raise ValueError("No local image")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as im:
            if getattr(im, "is_animated", False):
                raise ValueError("Animated IFC texture")
            return im.convert("RGBA")


def transform(st, op):
    if op:
        x = np.array(op.Axis1.DirectionRatios if op.Axis1 else (1., 0.))
        if not np.linalg.norm(x):
            raise ValueError("Degenerate texture axis")
        x /= np.linalg.norm(x)
        y = np.array([-x[1], x[0]])
        if op.Axis2 and y @ op.Axis2.DirectionRatios < 0:
            y *= -1
        sx = 1 if op.Scale is None else op.Scale
        sy = getattr(op, "Scale2", None)
        st = st @ np.stack([x*sx, y*(sx if sy is None else sy)]) + op.LocalOrigin.Coordinates
    st[:, 1] = 1 - st[:, 1]  # glTF's texture origin is top left
    if not np.isfinite(st).all() or (abs(st) > np.finfo("f4").max).any():
        raise ValueError("Invalid texture coordinates")
    return st


def values(data, indices):
    ix = np.asarray(indices)
    if ix.min() < 1:
        raise ValueError("Expected IFC 1-based indices")
    return np.asarray(data)[ix-1]


def corners(mapping, texture, scale, positions, faces):
    source = mapping.MappedTo
    coords = source.CoordIndex
    indices = values(source.PnIndex, coords) if source.PnIndex else coords
    points = (values(source.Coordinates.CoordList, indices) * scale).astype("<f4")
    uv = transform(np.asarray(mapping.TexCoords.TexCoordsList), texture.TextureTransform)
    st = values(uv, mapping.TexCoordIndex)
    normals = values(source.Normals, coords) if source.Normals else None

    # Canonicalize triangles and their three corners, then undo the native
    # permutation. Check every point, including UV seams and reversed faces.
    def order(xyz):
        order = np.lexsort(xyz.transpose(2, 0, 1)) + 3*np.arange(len(xyz))[:, None]
        keys = xyz.reshape(-1, 3)[order].reshape(-1, 9)
        return order[np.lexsort(keys.T)]

    # Closed seams often contain sin(2π) instead of 0 in the IFC. The
    # tessellator merges those vertices. Only snap the comparison keys (<1 pm).
    actual = positions[faces]
    points[np.abs(points) < 1e-12] = 0
    actual[np.abs(actual) < 1e-12] = 0
    a, b = order(points), order(actual)
    expected = points.reshape(-1, 3)[a]
    glb = faces.ravel()[b]
    if (not np.array_equal(expected, actual.reshape(-1, 3)[b]) or
            np.any(np.all(expected[:-1] == expected[1:], axis=(1, 2))) or
            np.any(np.all(expected[:, :-1] == expected[:, 1:], axis=2))):
        raise ValueError("Ambiguous or changed IFC tessellation")
    uv = np.zeros((len(positions), 2), dtype="<f4")
    uv[glb] = st.reshape(-1, 2)[a]
    if not np.array_equal(uv[glb], st.reshape(-1, 2)[a].astype("<f4")):
        raise ValueError("Unsplit UV seam")
    return uv, (glb, normals.reshape(-1, 3)[a]) if normals is not None else None


def append(doc, buf, data):
    buf.extend(b"\0" * (-len(buf) % 4))
    doc["bufferViews"].append({"buffer": 0, "byteOffset": len(buf)-8, "byteLength": len(data)})
    buf.extend(data)
    return len(doc["bufferViews"]) - 1


class SurfaceMaps:
    def __init__(self, model, scale, resource):
        self.scale, self.resource = scale, resource
        self.sources = {t.id(): t for t in model.by_type("IfcSurfaceTexture")}
        self.by_item = defaultdict(list)
        self.items, self.images, self.materials, self.issues = {}, {}, {}, {}
        if self.sources and model.schema != "IFC2X3":
            for m in model.by_type("IfcIndexedTriangleTextureMap"):
                self.by_item[m.MappedTo.id()].append(m)

    def observe(self, guid, geometry):
        if self.by_item:
            ids = geometry.item_ids
            if self.by_item.keys() & set(ids):
                self.items[guid] = np.array(ids)

    def material(self, texture, doc, buf, original):
        key = texture.id()
        if key not in self.images:
            im = pixels(texture, self.resource)
            image = BytesIO()
            im.save(image, "PNG")
            view = append(doc, buf, image.getvalue())
            index = len(doc.setdefault("images", []))
            doc["images"].append({"bufferView": view, "mimeType": "image/png"})
            doc.setdefault("samplers", []).append({"wrapS": 10497 if texture.RepeatS else 33071,
                                                   "wrapT": 10497 if texture.RepeatT else 33071})
            doc.setdefault("textures", []).append({"sampler": index, "source": index})
            self.images[key] = index, im.getextrema()[3][0] < 255
        if (key, original) not in self.materials:
            index, alpha = self.images[key]
            material = doc["materials"][original].copy()
            material["pbrMetallicRoughness"] = {**material["pbrMetallicRoughness"], "baseColorTexture": {"index": index}}
            if alpha:
                material["alphaMode"] = "BLEND"
            self.materials[key, original] = len(doc["materials"])
            doc["materials"].append(material)
        return self.materials[key, original]

    def bind(self, doc, buf, accessor):
        done = set()
        for node in doc["nodes"]:
            ids = self.items.get(node.get("name"))
            if ids is None or "mesh" not in node or node["mesh"] in done:
                continue
            done.add(node["mesh"])
            start = 0
            for p in doc["meshes"][node["mesh"]]["primitives"]:
                count = doc["accessors"][p["indices"]]["count"] // 3
                items = set(ids[start:start+count])
                start += count
                if len(items) != 1:
                    continue
                maps = self.by_item.get(items.pop())
                if not maps or len(maps) != 1 or len(maps[0].Maps) != 1:
                    continue
                mapping = maps[0]
                texture = mapping.Maps[0]
                if texture.Mode != "DIFFUSE" or not mapping.TexCoordIndex:
                    continue
                attrs = p["attributes"]
                try:
                    uv, normals = corners(mapping, texture, self.scale, accessor(doc, buf, attrs["POSITION"]),
                                          accessor(doc, buf, p["indices"]).reshape(-1, 3))
                except (ValueError, IndexError, TypeError):
                    self.issues[texture.id()] = "geometry"
                    continue
                try:
                    material = self.material(texture, doc, buf, p["material"])
                except (OSError, ValueError, OverflowError, Image.DecompressionBombError, Image.DecompressionBombWarning):
                    self.issues[texture.id()] = "image"
                    continue
                if normals is not None and "NORMAL" in attrs:
                    indices, source = normals
                    accessor(doc, buf, attrs["NORMAL"])[indices] = source
                view = append(doc, buf, uv.tobytes())
                doc["bufferViews"][view]["target"] = 34962
                attrs["TEXCOORD_0"] = len(doc["accessors"])
                doc["accessors"].append({"bufferView": view, "componentType": 5126, "type": "VEC2", "count": len(uv)})
                p["material"] = material
        if self.images:
            # Do not leave replaced source factors as unused GLB materials.
            primitives = [p for m in doc["meshes"] for p in m["primitives"] if "material" in p]
            indices = {v: i for i, v in enumerate(sorted({p["material"] for p in primitives}))}
            doc["materials"] = [doc["materials"][v] for v in indices]
            for p in primitives:
                p["material"] = indices[p["material"]]
            buf.extend(b"\0" * (-len(buf) % 4))
            doc["buffers"][0]["byteLength"] = len(buf)-8
            struct.pack_into("<I", buf, 0, len(buf)-8)

    def describe(self):
        for key, t in self.sources.items():
            row = {"stepId": key, "ifcType": t.is_a(), "mode": getattr(t, "Mode", None)}
            if key in self.issues or key not in self.images:
                row["issue"] = self.issues.get(key, "mapping")
            if key in self.images:
                row["texture"] = self.images[key][0]
            yield row
