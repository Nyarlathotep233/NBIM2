"""Reconcile the output with inverse assignments and original IFC port links."""
from collections import defaultdict
import json
from pathlib import Path
import tempfile

import ifcopenshell
from ifcopenshell.util.system import get_element_systems, get_port_element

from checks.engineering import services
from processor.ifc import convert


def check(name, expected):
    path = Path(".lab/samples", name + ".ifc")
    with tempfile.TemporaryDirectory() as temp:
        convert(path, Path(temp))
        data = json.loads(Path(temp, "objects.json").read_bytes())
    src = ifcopenshell.open(str(path))
    systems, owners = defaultdict(set), defaultdict(set)
    for group in data["systems"]:
        assert group["ifcType"] == src.by_guid(group["globalId"]).is_a()
        for member in group["members"]:
            src.by_guid(member)
            systems[member].add(group["globalId"])
    for obj in data["objects"]:
        guid = obj["globalId"]
        for port in obj.get("ports", ()):
            owners[port].add(guid)
        if obj["ifcType"] != "IfcProject":
            assert systems[guid] == {s.GlobalId for s in get_element_systems(src.by_guid(guid))}
    ports = src.by_type("IfcPort")
    for port in ports:
        element = get_port_element(port)
        assert owners[port.GlobalId] == ({element.GlobalId} if element else set())
    links = {link["globalId"]: link for link in data.get("portLinks", ())}
    assert len(src.by_type("IfcRelConnectsPorts")) == len(links)
    for rel in src.by_type("IfcRelConnectsPorts"):
        output = links[rel.GlobalId]
        assert output["relatingPort"] == rel.RelatingPort.GlobalId
        assert output["relatedPort"] == rel.RelatedPort.GlobalId
        assert output.get("realizingElement") == (rel.RealizingElement.GlobalId if rel.RealizingElement else None)
    counts = (len(data["systems"]), len(ports), len(links))
    assert counts == expected, counts
    print(name, src.schema, "systems, ports, links", counts, flush=True)


if __name__ == "__main__":
    services()
    check("Building-Hvac", (1, 0, 0))
    check("DigitalHubVent", (4, 2656, 1310))
