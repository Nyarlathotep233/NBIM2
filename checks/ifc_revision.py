"""Create a controlled revision locally, never edit the original DigitalHub IFC."""
from pathlib import Path
import sys

import ifcopenshell
from ifcopenshell.api.geometry import unassign_representation
from ifcopenshell.api.root import reassign_class


def revision(path):
    model = ifcopenshell.open(".lab/samples/DigitalHub2.ifc")
    roof = model.by_guid("0CWDnGbzX4Sf1BesL9Tj4o")
    roof = reassign_class(model, product=roof, ifc_class="IfcSlab", predefined_type="ROOF")
    assert roof.is_a("IfcSlab") and roof.GlobalId == "0CWDnGbzX4Sf1BesL9Tj4o"
    empty = model.by_guid("3BmeJtEDj3AQO77Os2w6ZR")
    for rep in empty.Representation.Representations:
        unassign_representation(model, product=empty, representation=rep)
    assert not empty.Representation
    changed = model.by_guid("3BmeJtEDj3AQO77Os2w6ld")
    changed.Name = "Revision test slab"
    basis = changed.ObjectPlacement.RelativePlacement
    basis.Location = model.createIfcCartesianPoint((0., 0., .375))
    changed.Representation.Representations[0].Items[0].Depth = .4
    if path.exists():
        raise FileExistsError(path)
    model.write(str(path))


if __name__ == "__main__":
    revision(Path(sys.argv[1]))
