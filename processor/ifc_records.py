"""Authoring context and association index for an immutable IFC publication.

Source references are metadata. Never open locations, fetch documents or
substitute source construction materials for presentation styles.
"""
from collections import defaultdict

import ifcopenshell.geom as geom
import ifcopenshell.ifcopenshell_wrapper as geometry_types
from ifcopenshell.util.shape import get_shape_vertices
import numpy as np


def drawings(products, types, entity):
    settings = geom.settings()
    settings.set("dimensionality", geometry_types.CURVES)
    views = {}

    def attach(owner, rep):
        context = rep.ContextOfItems
        name = rep.RepresentationIdentifier
        view = views.setdefault((context.id(), name), {})
        if not view:
            view.update(kind="view", item=entity(context), members=set())
            if name is not None:
                view["identifier"] = name
        view["members"].add(owner.GlobalId)
        # The occurrence and representation are both explicit. In particular
        # do not trace a floorplan from the silhouette of the 3D body.
        if not owner.is_a("IfcProduct") or not (
            name in ("Plan", "Axis", "FootPrint", "Annotation") or
            rep.RepresentationType in ("Curve2D", "GeometricCurveSet", "Annotation2D")):
            return
        item = {"globalId": owner.GlobalId, "stepId": rep.id()}
        if rep.RepresentationType is not None:
            item["representationType"] = rep.RepresentationType
        try:
            shape = geom.create_shape(settings, owner, rep)
            if shape and shape.geometry.edges:
                xyz = get_shape_vertices(shape, shape.geometry)
                if not np.isfinite(xyz).all():
                    raise ValueError("Invalid coordinates")
                item.update(vertices=xyz.ravel().tolist(), edges=list(shape.geometry.edges))
            else:
                item["issue"] = "noEdges"
        except (RuntimeError, ValueError):
            item["issue"] = "curve"
        view.setdefault("drawings", []).append(item)

    for product in products:
        if product.Representation:
            for rep in product.Representation.Representations:
                attach(product, rep)
    for product in types:
        for mapping in product.RepresentationMaps or ():
            attach(product, mapping.MappedRepresentation)
    for view in views.values():
        view["members"] = sorted(view["members"])
        yield view


def components(source, entity):
    """Follow the declared set and list order. No derived thickness or quantity."""
    item = source
    for attr in ("ForLayerSet", "ForProfileSet", "ReferencedSource",
                 "ReferencedDocument", "ReferencedLibrary"):
        definition = getattr(source, attr, None)
        if definition is not None:
            item = definition
            yield {"item": entity(item), "role": attr}
            break
    for attr in ("MaterialLayers", "MaterialConstituents", "MaterialProfiles", "Materials"):
        for member in getattr(item, attr, None) or ():
            entry = {"item": entity(member), "role": attr}
            for key in ("Material", "Profile"):
                part = getattr(member, key, None)
                if part is not None:
                    entry[key.lower()] = entity(part)
            yield entry


def catalog(model, products, types, records, attributes, measures):
    def entity(obj):
        attrs = attributes(obj)
        info = {"stepId": obj.id(), "ifcType": obj.is_a(), "attributes": attrs}
        if guid := getattr(obj, "GlobalId", None):
            info["globalId"] = guid
        if units := measures.attributes(obj, attrs):
            info["units"] = units
        return info

    yield from drawings(products, types, entity)
    occurrences = defaultdict(set)
    for link in model.by_type("IfcRelDefinesByType"):
        occurrences[link.RelatingType.id()].update(o.GlobalId for o in link.RelatedObjects
                                                    if o.is_a("IfcProduct") and o.GlobalId in records)

    relations = (
        ("material", "IfcRelAssociatesMaterial", "RelatingMaterial"),
        ("classification", "IfcRelAssociatesClassification", "RelatingClassification"),
        ("document", "IfcRelAssociatesDocument", "RelatingDocument"),
        ("library", "IfcRelAssociatesLibrary", "RelatingLibrary"),
        ("group", "IfcRelAssignsToGroup", "RelatingGroup"),
    )
    for kind, relation, attribute in relations:
        sets = {}
        for rel in model.by_type(relation):
            source = getattr(rel, attribute)
            if kind == "group" and source.is_a("IfcSystem") and source.is_a() not in (
                    "IfcZone", "IfcStructuralAnalysisModel"):
                continue  # existing systems/ports index
            item = sets.setdefault(source.id(), {})
            if not item:
                item.update(kind=kind, item=entity(source), members=set())
                if parts := list(components(source, entity)):
                    item["parts"] = parts
            for obj in rel.RelatedObjects:
                gid = getattr(obj, "GlobalId", None)
                if obj.is_a("IfcTypeObject") and obj.id() in occurrences:
                    # A type association is not a direct occurrence assignment.
                    item.setdefault("byType", {})[obj.id()] = {
                        "item": entity(obj), "members": sorted(occurrences[obj.id()])}
                elif gid in records and records[gid]["ifcType"] == obj.is_a():
                    item["members"].add(gid)
        for item in sets.values():
            item["members"] = sorted(item["members"])
            if "byType" in item:
                item["byType"] = list(item["byType"].values())
            yield item

    boundaries = {}
    for rel in model.by_type("IfcRelSpaceBoundary"):
        space = rel.RelatingSpace
        if space.GlobalId not in records:
            continue
        entry = boundaries.setdefault(space.id(), {})
        if not entry:
            entry.update(kind="boundary", item=entity(space), members=set(), parts=[])
        edge = {"item": entity(rel), "role": "RelatedBuildingElement"}
        linked = rel.RelatedBuildingElement
        if linked is not None:
            edge["related"] = linked.GlobalId
            if linked.GlobalId in records:
                entry["members"].add(linked.GlobalId)
        entry["parts"].append(edge)
    for item in boundaries.values():
        item["members"] = sorted(item["members"])
        yield item
