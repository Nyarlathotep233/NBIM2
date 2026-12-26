"""Local review experiment: IFC → IfcOpenShell GLB + queryable object index.

Source IFC remains authoritative. The native serializer emits IFC GlobalIds as names
with use-element-guids. Verify these once against the iterator and bake explicit
source links, so renderers never resolve entity identities from node names.
"""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import sys
from time import perf_counter
from uuid import uuid4

import ifcopenshell as ifc
import ifcopenshell.geom as geom
import ifcopenshell.ifcopenshell_wrapper as geometry_types
import numpy as np
from ifcopenshell.util import element, geolocation, placement, system, unit
from pyproj import CRS, Geod, Transformer, network
from pyproj.exceptions import ProjError

if not __package__:
    # The isolated worker is started with -I from the conversion directory.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from ifc_textures import SurfaceMaps
    from ifc_records import catalog
else:
    from .ifc_textures import SurfaceMaps
    from .ifc_records import catalog


def encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def attributes(entity):
    return {k: v for k, v in entity.get_info().items()
            if k not in ("id", "type", "GlobalId") and isinstance(v, (int, float, str, bool))}


# The 0.9 symbol table doesn't cover e.g. KELVIN and WATT. Format only
# declared IFC units. Never derive an area unit from a length unit or
# convert the underlying number. Keep non-SI names exactly as authored.
SI_SYMBOLS = {
    **unit.unit_symbols, "SQUARE_METRE": "m²", "CUBIC_METRE": "m³",
    "AMPERE": "A", "BECQUEREL": "Bq", "CANDELA": "cd", "COULOMB": "C",
    "DEGREE_CELSIUS": "°C", "FARAD": "F", "GRAY": "Gy", "HENRY": "H",
    "HERTZ": "Hz", "JOULE": "J", "KELVIN": "K", "LUMEN": "lm", "LUX": "lx",
    "MOLE": "mol", "OHM": "Ω", "RADIAN": "rad", "SIEMENS": "S", "SIEVERT": "Sv",
    "STERADIAN": "sr", "TESLA": "T", "VOLT": "V", "WATT": "W", "WEBER": "Wb",
}
SUPERSCRIPT = str.maketrans("-0123456789", "⁻⁰¹²³⁴⁵⁶⁷⁸⁹")


def symbol(u):
    if u.is_a("IfcMonetaryUnit"):
        return u.Currency
    if u.is_a("IfcSIUnit"):
        return unit.prefix_symbols.get(u.Prefix, "") + SI_SYMBOLS.get(u.Name, u.Name)
    if u.is_a("IfcDerivedUnit"):
        parts = []
        for item in u.Elements:
            s, power = symbol(item.Unit), item.Exponent
            if power != 1:
                if not item.Unit.is_a("IfcSIUnit") or s.endswith(("²", "³")):
                    s = f"({s})"
                s += str(power).translate(SUPERSCRIPT)
            parts.append(s)
        return "·".join(parts)
    return u.Name


class Measures:
    """Sparse unit annotations parallel to raw values, scoped to one file."""
    def __init__(self, model):
        self.model = model
        self.defaults = {}
        self.fields = {}
        self.labels = {}
        # Some IFC4 writers serialize the set directly as (#a,#b) rather
        # than IFCPROPERTYSETDEFINITIONSET((#a,#b)). IfcOpenShell exposes
        # a tuple in that case. Keep all members without rewriting the IFC.
        self.aggregate_items = {o.id() for rel in model.by_type("IfcRelDefinesByProperties")
                                if isinstance(rel.RelatingPropertyDefinition, tuple)
                                for o in rel.RelatedObjects}
        projects = model.by_type("IfcProject")
        assignment = projects[0].UnitsInContext if len(projects) == 1 else None
        if assignment:
            for u in assignment.Units:
                kind = "MONETARYUNIT" if u.is_a("IfcMonetaryUnit") else u.UnitType
                if kind != "USERDEFINED":
                    self.defaults[kind] = symbol(u) if kind not in self.defaults else None

    def measure(self, name):
        if name and name.endswith("Measure"):
            return self.defaults.get(unit.get_measure_unit_type(name))

    def attributes(self, obj, values):
        kind = obj.is_a()
        if kind not in self.fields:
            fields = self.fields[kind] = {}
            for attr in obj.declaration.all_attributes():
                t = attr.type_of_attribute()
                if isinstance(t, ifc.ifcopenshell_wrapper.named_type):
                    if s := self.measure(t.declared_type().name()):
                        fields[attr.name()] = s
        return {k: v for k, v in self.fields[kind].items() if type(values.get(k)) in (int, float)}

    def entry(self, prop):
        if prop.is_a("IfcComplexProperty") or prop.is_a("IfcPhysicalComplexQuantity"):
            children = prop.HasProperties if prop.is_a("IfcComplexProperty") else prop.HasQuantities
            return {child.Name: s for child in children if (s := self.entry(child))}
        if explicit := getattr(prop, "Unit", None):
            return symbol(explicit)
        if prop.is_a("IfcPhysicalSimpleQuantity"):
            t = prop.declaration.attribute_by_index(3).type_of_attribute()
            if isinstance(t, ifc.ifcopenshell_wrapper.named_type):
                return self.measure(t.declared_type().name())
        if prop.is_a("IfcPropertySingleValue") and prop.NominalValue is not None:
            return self.measure(prop.NominalValue.is_a())

    def property_groups(self, obj, quantities):
        options = dict(psets_only=not quantities, qtos_only=quantities, verbose=not quantities)
        if obj.id() not in self.aggregate_items:
            return element.get_psets(obj, **options)
        inherited = element.get_type(obj)
        values = element.get_psets(inherited, should_inherit=False, **options) if inherited else {}
        for rel in obj.IsDefinedBy:
            if not rel.is_a("IfcRelDefinesByProperties"):
                continue
            definitions = rel.RelatingPropertyDefinition
            if not isinstance(definitions, tuple):
                definitions = (definitions.wrappedValue if definitions.is_a("IfcPropertySetDefinitionSet")
                               else (definitions,))
            for item in definitions:
                if quantities and not item.is_a("IfcElementQuantity"):
                    continue
                if not quantities and not (item.is_a("IfcPropertySet") or item.is_a("IfcPreDefinedPropertySet")):
                    continue
                values.setdefault(item.Name, {}).update(element.get_property_definition(item, verbose=not quantities))
        return values

    def groups(self, obj, annotations, quantities=False):
        # IfcOpenShell 0.9.0.post1's verbose get_quantities reads a nonexistent
        # 'class' on complex quantities. Resolve via the returned set instead.
        values = self.property_groups(obj, quantities)
        entries = {}
        for name, group in values.items():
            group_id = group.pop("id")
            if quantities:
                units = {q.Name: s for q in self.model.by_id(group_id).Quantities if (s := self.entry(q))}
            else:
                units = {}
                for key, cell in group.items():
                    if not isinstance(cell, dict) or "class" not in cell:
                        continue  # An attribute on an IfcPreDefinedPropertySet
                    group[key] = cell["value"]
                    if cell["value"] is not None:
                        ref = cell["id"]
                        if ref not in self.labels:
                            self.labels[ref] = self.entry(self.model.by_id(ref))
                        if self.labels[ref]:
                            units[key] = self.labels[ref]
                if any(type(v) in (int, float) and k not in units for k, v in group.items()):
                    definition = self.model.by_id(group_id)
                    if not definition.is_a("IfcPropertySet"):
                        units.update(self.attributes(definition, group))
            if units:
                entries[name] = units
        if entries:
            annotations["quantities" if quantities else "properties"] = entries
        return values


def describe(obj, measures):
    parent = element.get_parent(obj)
    units = {}
    result = {
        "globalId": obj.GlobalId,
        "ifcType": obj.is_a(),
        "attributes": attributes(obj),
        "parent": parent.GlobalId if parent else None,
        "properties": measures.groups(obj, units),
        "quantities": measures.groups(obj, units, quantities=True),
    }
    if fields := measures.attributes(obj, result["attributes"]):
        units["attributes"] = fields
    if obj.is_a("IfcTypeProduct"):
        result["typeProduct"] = True
    if obj.is_a("IfcOpeningElement") or obj.is_a("IfcSpace"):
        result["volume"] = True
    if obj.is_a("IfcGrid"):
        # The owning grid, not the axis tag or list index, has a GlobalId.
        result["gridAxes"] = {key: [attributes(a) for a in axes]
                              for key in ("UAxes", "VAxes", "WAxes") if (axes := getattr(obj, key))}
    related = element.get_type(obj)
    if related is not None and related.GlobalId and related.GlobalId != obj.GlobalId:
        result["typeObject"] = {
            "globalId": related.GlobalId, "ifcType": related.is_a(), "attributes": attributes(related),
        }
        if fields := measures.attributes(related, result["typeObject"]["attributes"]):
            units["typeObject"] = fields
    if units:
        result["units"] = units
    return result


def accessor(doc, buf, index):
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    # Eight-byte BIN header, then the native serializer's vertex or index buffer.
    offset = 8 + view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    dtype = np.dtype({5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[acc["componentType"]])
    width = {"VEC3": 3, "SCALAR": 1}[acc["type"]]
    return np.ndarray((acc["count"], width), dtype=dtype, buffer=buf, offset=offset,
                      strides=(view.get("byteStride", width * dtype.itemsize), dtype.itemsize))


def link_glb(binary, emitted, objects, textures):
    magic, version, total, length, kind = struct.unpack_from("<4sIII4s", binary)
    if (magic, version, total, kind) != (b"glTF", 2, len(binary), b"JSON"):
        raise ValueError("IfcOpenShell GLB header mismatch")
    doc = json.loads(binary[20:20 + length])
    nodes = [n for n in doc["nodes"] if "mesh" in n]
    if Counter(n.get("name") for n in nodes) != Counter(emitted):
        raise ValueError("GLB source links do not match the IFC iterator")
    buf = bytearray(binary[20 + length:])
    textures.bind(doc, buf, accessor)
    tris = 0
    segments = {"gridSegments": 0, "annotationSegments": 0}
    normals = defaultdict(set)
    # Scope these IDs to this immutable publication. They identify glTF
    # rendering materials, not IFC construction materials or business objects.
    for material in doc.get("materials", []):
        material.setdefault("extras", {})["nbim2MaterialId"] = str(uuid4())
    for node in nodes:
        node["extras"] = {"ifcGlobalId": node.pop("name")}
        record = objects[node["extras"]["ifcGlobalId"]]
        for primitive in doc["meshes"][node["mesh"]]["primitives"]:
            if primitive.get("mode") == 1:
                count = doc["accessors"][primitive["indices"]]["count"]
                key = {"IfcGrid": "gridSegments", "IfcAnnotation": "annotationSegments"}.get(record["ifcType"])
                if count % 2 or not key:
                    raise ValueError("Unexpected IFC line primitive")
                segments[key] += count // 2
                record[key] = record.get(key, 0) + count // 2
            if primitive.get("mode", 4) == 4:
                if "material" in primitive:
                    material = doc["materials"][primitive["material"]]["extras"]["nbim2MaterialId"]
                    used = record.setdefault("renderMaterials", [])
                    if material not in used:
                        used.append(material)
                tris += doc["accessors"][primitive["indices"]]["count"] // 3
                if "NORMAL" in primitive["attributes"]:
                    attrs = primitive["attributes"]
                    normals[attrs["NORMAL"]].add((attrs["POSITION"], primitive["indices"]))
    corrected = rebuilt = unresolved = 0
    for i, parts in normals.items():
        acc = doc["accessors"][i]
        vectors = accessor(doc, buf, i)
        lengths = np.linalg.norm(vectors, axis=1)
        zero = lengths == 0
        if zero.any():
            # A zero vector cannot be normalized. Use only incident triangles with
            # the same vertex index; don't smooth across split IFC material seams.
            sums = np.zeros_like(vectors, dtype=np.float64)
            for pos, idx in parts:
                faces = accessor(doc, buf, idx).reshape(-1, 3)
                incident = faces[zero[faces].any(axis=1)]
                a, b, c = accessor(doc, buf, pos)[incident].astype(np.float64).transpose(1, 0, 2)
                np.add.at(sums, incident, np.cross(b-a, c-a)[:, None, :])
            size = np.linalg.norm(sums, axis=1)
            fix = zero & (size > 0)
            vectors[fix] = sums[fix] / size[fix, None]
            rebuilt += int(fix.sum())
            unresolved += int((zero & ~fix).sum())
        bad = (abs(lengths - 1) > 1e-6) & (lengths > 0)
        if bad.any():
            vectors[bad] /= lengths[bad, None]
            corrected += int(bad.sum())
        if (textures.images or bad.any() or zero.any()) and "min" in acc:
            acc["min"] = vectors.min(axis=0).tolist()
            acc["max"] = vectors.max(axis=0).tolist()
    js = encode(doc)
    js += b" " * (-len(js) % 4)
    header = struct.pack("<4sIII4s", magic, version, 20 + len(js) + len(buf), len(js), kind)
    return header + js + buf, {"nodes": len(nodes), "meshes": len(doc["meshes"]),
                               "triangles": tris, **segments, "materials": len(doc.get("materials", [])),
                               "normalizedNormals": corrected, "rebuiltNormals": rebuilt,
                               "unresolvedNormals": unresolved}


def _map_reference(op, metres):
    """One horizontal control point, not a reprojection of the IFC geometry."""
    target = op.TargetCRS
    match = re.fullmatch(r"EPSG:(\d+)", target.Name or "", re.I)
    if not match or not target.is_a("IfcProjectedCRS"):
        raise ValueError("CRS")
    crs = CRS.from_epsg(int(match[1]))
    if not crs.is_projected or {axis.direction for axis in crs.axis_info[:2]} != {"east", "north"}:
        raise ValueError("axes")
    if not op.SourceCRS.is_a("IfcGeometricRepresentationContext"):
        raise ValueError("context")
    wcs = placement.get_axis2placement(op.SourceCRS.WorldCoordinateSystem)
    xyz = wcs[:3, 3] * metres
    map_unit = target.MapUnit
    if map_unit:
        if not map_unit.is_a("IfcSIUnit") or map_unit.Name != "METRE":
            raise ValueError("unit")
        length = unit.get_prefix_multiplier(map_unit.Prefix) if map_unit.Prefix else 1.
    else:
        length = metres
    east, north = op.Eastings*length, op.Northings*length
    factor_x, factor_y = [a.unit_conversion_factor for a in crs.axis_info[:2]]
    tr = Transformer.from_crs(crs, 4326, always_xy=True, allow_ballpark=False, only_best=True)

    def project(x, y):
        return tr.transform(x/factor_x, y/factor_y, errcheck=True)

    lon, lat = project(east, north)
    result = dict(source=[xyz[0], xyz[2], -xyz[1]], longitude=lon, latitude=lat,
                  elevation=op.OrthogonalHeight*length, easting=east, northing=north)
    if op.Scale is not None:
        result["mapScale"] = op.Scale
    # Find the tangent direction of the source X axis in true ENU, rather
    # than treating grid north as true north or scaling physical BIM metres.
    x, y = op.XAxisAbscissa, op.XAxisOrdinate
    if x is not None and y is not None and (x or y) and np.allclose(wcs[:3, 2], [0, 0, 1]):
        direction = wcs[:3, :3].T[:, 0]
        dx, dy, _ = geolocation.xyz2enh(*direction, x_axis_abscissa=x, x_axis_ordinate=y,
                                        factor_x=getattr(op, "FactorX", 1), factor_y=getattr(op, "FactorY", 1))
        size = math.hypot(dx, dy)
        if not size:
            return result
        end = project(east + dx/size, north + dy/size)
        angle = Geod(ellps="WGS84").inv(lon, lat, *end)[0]
        if math.isfinite(angle):
            result["yaw"] = math.remainder(90 - angle, 360)
    return result


def references(model, metres):
    # Never resolve a user-supplied CRS string as a path or fetch grid files.
    network.set_network_enabled(False)
    if model.schema != "IFC2X3":
        for op in model.by_type("IfcMapConversion"):
            row = dict(method="IfcMapConversion", crs=getattr(op.TargetCRS, "Name", None))
            try:
                row.update(_map_reference(op, metres))
            except (ProjError, ValueError, AttributeError, TypeError, IndexError, RuntimeError):
                row["issue"] = "无法从该坐标系、单位及本机投影数据确定水平基点。"
            yield row
    contexts = [c for c in model.by_type("IfcGeometricRepresentationContext", include_subtypes=False)
                if c.ContextType == "Model" and c.CoordinateSpaceDimension == 3]
    for site in model.by_type("IfcSite"):
        if not site.RefLongitude and not site.RefLatitude:
            continue
        row = dict(method="IfcSite", globalId=site.GlobalId)
        try:
            if not site.ObjectPlacement or not site.ObjectPlacement.is_a("IfcLocalPlacement"):
                raise ValueError("site")
            xyz = placement.get_local_placement(site.ObjectPlacement)[:3, 3] * metres
            row.update(source=[xyz[0], xyz[2], -xyz[1]],
                       longitude=geolocation.dms2dd(*site.RefLongitude),
                       latitude=geolocation.dms2dd(*site.RefLatitude))
            if site.RefElevation is not None:
                row["elevation"] = site.RefElevation * metres
            if len(contexts) == 1 and contexts[0].TrueNorth:
                x, y = contexts[0].TrueNorth.DirectionRatios[:2]
                if x or y:
                    row["yaw"] = -geolocation.yaxis2angle(x, y)
        except (AssertionError, ValueError, TypeError, AttributeError, RuntimeError):
            row["issue"] = "无法确定场地的经纬度或局部基点。"
        yield row


def presentation_layers(model):
    # A layer belongs to representations or representation items, not
    # necessarily the whole product. STEP ids are local to this version.
    for layer in model.by_type("IfcPresentationLayerAssignment"):
        related = element.get_elements_by_layer(model, layer)
        yield {
            "stepId": layer.id(), "ifcType": layer.is_a(), "attributes": attributes(layer),
            "assignedItems": [item.id() for item in layer.AssignedItems],
            "members": sorted(e.GlobalId for e in related if e.is_a("IfcProduct")),
        }


def networks(model, products, objects):
    # Same grouping semantics as ifcopenshell.util.system.get_element_systems,
    # enumerating each IfcRelAssignsToGroup just once. A member (including
    # a port) may belong to multiple systems, even of the same type.
    groups = []
    for group in model.by_type("IfcSystem"):
        if group.is_a() in ("IfcStructuralAnalysisModel", "IfcZone"):
            continue
        members = system.get_system_elements(group)
        groups.append({"globalId": group.GlobalId, "ifcType": group.is_a(), "attributes": attributes(group),
                       "members": sorted({member.GlobalId for member in members})})
    result = {"systems": groups} if groups else {}
    if model.by_type("IfcPort"):
        for product in products:
            ports = system.get_ports(product)
            if ports:
                objects[product.GlobalId]["ports"] = [p.GlobalId for p in ports]
        # Keep the relationship roles intact, not an inferred flow graph.
        links = []
        for rel in model.by_type("IfcRelConnectsPorts"):
            link = {"globalId": rel.GlobalId, "relatingPort": rel.RelatingPort.GlobalId,
                    "relatedPort": rel.RelatedPort.GlobalId}
            if rel.RealizingElement:
                link["realizingElement"] = rel.RealizingElement.GlobalId
            links.append(link)
        if links:
            result["portLinks"] = links
    return result


def type_geometry(settings, types):
    # A type library has no occurrences. Keep the Body in its own representation
    # coordinates and identify the type itself, never invent an IfcProduct.
    for entity in types:
        bodies = [m.MappedRepresentation for m in entity.RepresentationMaps or ()
                  if m.MappedRepresentation.RepresentationIdentifier == "Body"]
        if len(bodies) != 1:
            continue
        body = geom.create_shape(settings, bodies[0])
        if body and body.faces:
            element_data = geometry_types.element(settings, entity.id(), -1, entity.Name or "", entity.is_a(),
                                                  entity.GlobalId, "Body", geometry_types.matrix4(), entity)
            yield geometry_types.triangulation_element(element_data, body)


def convert(source: Path, out: Path, *, archive=None, resource=None):
    started = perf_counter()
    model = ifc.open(str(source))
    products = model.by_type("IfcProduct")
    types = () if products else model.by_type("IfcTypeProduct")
    records = products + types + model.by_type("IfcProject")
    scale = unit.calculate_unit_scale(model)
    textures = SurfaceMaps(model, scale, resource)
    ids = [p.GlobalId for p in records]
    if not all(ids) or len(ids) != len(set(ids)):
        raise ValueError("Cannot establish unambiguous GlobalId for this IFC")
    measures = Measures(model)
    objects = {obj.GlobalId: describe(obj, measures) for obj in records}
    settings = geom.settings()
    settings.set("use-element-guids", True)
    settings.set("weld-vertices", False)
    out.mkdir(parents=True, exist_ok=True)
    target = out / "geometry.glb"
    writer = geom.serializers.glb(str(target), settings)
    writer.setFile(model)
    writer.setUnitNameAndMagnitude("METER", 1.)
    writer.writeHeader()
    emitted = []
    shapes = type_geometry(settings, types) if types else geom.iterate(settings, model, num_threads=2, include=products)
    for shape in shapes:
        if shape.guid not in objects:
            raise ValueError("Iterator produced an object not in the IFC index")
        # A valid Boolean difference can be empty. IfcOpenShell returns the
        # product but writes no GLB node. Keep its metadata and report the
        # absent geometry. Still reconcile every non-empty mesh below.
        mesh = shape.geometry
        if not mesh.material_ids_buffer and not mesh.faces_buffer and not mesh.edges_buffer:
            continue
        textures.observe(shape.guid, mesh)
        writer.write(shape)
        emitted.append(shape.guid)
    # Grids and model annotations use curves. Request them separately:
    # enabling them globally would also draw profile lines and wall axes.
    line_products = list(model.by_type("IfcGrid"))
    for annotation in model.by_type("IfcAnnotation"):
        reps = annotation.Representation and annotation.Representation.Representations
        if reps and all(r.ContextOfItems.ContextType == "Model" for r in reps):
            line_products.append(annotation)
    if line_products:
        curves = geom.settings()
        curves.set("dimensionality", geometry_types.CURVES)
        for shape in geom.iterate(curves, model, include=line_products):
            if shape.geometry.edges and not shape.geometry.faces:
                writer.write(shape)
                emitted.append(shape.guid)
    writer.finalize()
    del writer
    if not emitted:
        raise ValueError("No drawable IFC geometry")
    linked, stats = link_glb(target.read_bytes(), emitted, objects, textures)
    target.write_bytes(linked)
    drawn = set(emitted)
    for key, record in objects.items():
        record["geometry"] = key in drawn
    not_written = []
    for product in products:
        if not product.Representation or product.GlobalId in drawn:
            continue
        not_written.append(product.GlobalId)
        # Describe only direct representation items. Do not generate thickness
        # or infer a missing face from an invalid extrusion.
        reps = product.Representation.Representations
        if reps is None or any(rep.Items is None for rep in reps):
            continue
        items = [item for rep in reps for item in rep.Items]
        facts = {"items": len(items)}
        count = sum(1 for item in items if item.is_a("IfcExtrudedAreaSolid")
                    and item.Depth is not None and item.Depth <= 0)
        if count:
            facts["nonPositiveDepth"] = count
        objects[product.GlobalId]["representation"] = facts
    original = archive or source
    with original.open("rb") as stream:
        source_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    index = {
        "schema": model.schema_identifier,
        "sourceSHA256": source_hash,
        "metresPerSourceLengthUnit": scale,
        "mapConversions": [attributes(e) for e in model.by_type("IfcMapConversion")]
                          if model.schema != "IFC2X3" else [],
        "objects": list(objects.values()),
        "representedNotEmitted": not_written,
        "presentationLayers": list(presentation_layers(model)),
        "sourceRecords": list(catalog(model, products, types, objects, attributes, measures)),
        **networks(model, products, objects),
    }
    if types:
        stats["productTypes"] = len(types)
        not_written.extend(t.GlobalId for t in types if t.RepresentationMaps and t.GlobalId not in drawn)
    if textures.sources:
        index["surfaceTextures"] = list(textures.describe())
        stats.update(sourceTextures=len(textures.sources), embeddedTextures=len(textures.images))
    if archive:
        stats.update(kind="ifc", sourceFormat="IFCZIP")
        with source.open("rb") as f:
            index["ifcSHA256"] = hashlib.file_digest(f, "sha256").hexdigest()
    index["references"] = list(references(model, index["metresPerSourceLengthUnit"]))
    metadata = encode(index)
    (out / "objects.json").write_bytes(metadata)
    stats.update(schema=index["schema"], products=len(products), withGeometry=len(drawn),
                 representedNotEmitted=len(not_written), volumes=sum(bool(x.get("volume")) for x in objects.values()),
                 propertyGroups=sum(len(x["properties"]) for x in objects.values()),
                 sourceBytes=original.stat().st_size, geometryBytes=len(linked), indexBytes=len(metadata),
                 seconds=round(perf_counter() - started, 3))
    (out / "stats.json").write_bytes(encode(stats))
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    print(json.dumps(convert(args.source, args.out)))
