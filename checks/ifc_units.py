"""Real IFC value parity, plus isolated changes in memory to test declared unit precedence."""
from collections import Counter
from unittest import TestCase

import ifcopenshell
from ifcopenshell.util import element

from checks.samples import ROOT
from processor.ifc import Measures, describe


def load(name):
    return ifcopenshell.open(str(ROOT / "samples" / (name + ".ifc")))


class MeasureTests(TestCase):
    def test_values(self):
        for name in ("Architectural", "Duplex", "DigitalHub1", "DigitalHub2"):
            with self.subTest(sample=name):
                model = load(name)
                labels = Measures(model)
                counts = Counter()

                def add(entries):
                    for v in entries.values():
                        if isinstance(v, str):
                            counts[v] += 1
                        else:
                            add(v)

                for e in model.by_type("IfcProduct") + model.by_type("IfcProject"):
                    row = describe(e, labels)
                    add(row.get("units", {}))
                    for category in ("properties", "quantities"):
                        expected = element.get_psets(e, psets_only=category == "properties",
                                                     qtos_only=category == "quantities")
                        for group in expected.values():
                            group.pop("id")
                        self.assertEqual(expected, row[category])
                print(name, counts)
                if name == "DigitalHub2":
                    panel = describe(model.by_guid("0qHt$K$J1CDgKrHmzIgbUy"), labels)
                    q = panel["units"]["quantities"]["Qto_SlabBaseQuantities"]
                    self.assertEqual(q["Dämmung - hart"]["Width"], "m")
                    self.assertEqual(q["GrossVolume"], "m³")
                    win = describe(model.by_guid("03iwAedpj2TfaeVhYaw$W$"), labels)
                    self.assertEqual(win["units"]["attributes"]["OverallWidth"], "m")
                    units = win["units"]["properties"]
                    self.assertEqual(units["Abmessungen(Type)"]["Breite"], "m")
                    self.assertEqual(units["Pset_WindowCommon"]["ThermalTransmittance"], "kg·K⁻¹·s⁻³")
                    self.assertNotIn("IsExternal", units["Pset_WindowCommon"])
                if name == "Duplex":
                    flight = describe(model.by_type("IfcStairFlight")[0], labels)
                    self.assertNotIn("NumberOfRiser", flight["units"]["attributes"])

    def test_project_and_override(self):
        model = load("Architectural")
        slab = model.by_guid("3zR0BOEcLADRKln4HYporH")
        qto = "Qto_SlabBaseQuantities"

        def read():
            row = describe(slab, Measures(model))
            self.assertEqual(row["quantities"][qto]["Depth"], 250)
            return row["units"]["quantities"][qto]

        self.assertEqual(read(), dict(Depth="mm", NetArea="m²", NetVolume="m³"))
        group = model.by_id(element.get_psets(slab, qtos_only=True)[qto]["id"])
        depth = next(p for p in group.Quantities if p.Name == "Depth")
        depth.Unit = model.createIfcSIUnit(None, "LENGTHUNIT", "CENTI", "METRE")
        self.assertEqual(read()["Depth"], "cm")
        depth.Unit = None
        assignment = model.by_type("IfcProject")[0].UnitsInContext
        assignment.Units = [u for u in assignment.Units if u.UnitType != "LENGTHUNIT"]
        self.assertEqual(read(), dict(NetArea="m²", NetVolume="m³"))
        assignment.Units = [u for u in assignment.Units if u.UnitType != "AREAUNIT"]
        self.assertEqual(read(), dict(NetVolume="m³"))

    def test_aggregate_property_sets(self):
        # Same two source definitions, but one direct STEP set as seen in
        # Rotterdam FME. Preserve property and quantity groups and their units.
        model = load("Architectural")
        slab = model.by_guid("3zR0BOEcLADRKln4HYporH")
        expected = describe(slab, Measures(model))
        first, second = slab.IsDefinedBy
        key = first.RelatingPropertyDefinition.id()
        group = f"(#{key},#{second.RelatingPropertyDefinition.id()})"
        relation = first.to_string().replace(f",#{key})", f",{group})")
        text = model.to_string().replace(first.to_string(), relation).replace(second.to_string()+";", "")
        other = ifcopenshell.file.from_string(text)
        record = other.by_guid(slab.GlobalId)
        self.assertIsInstance(record.IsDefinedBy[0].RelatingPropertyDefinition, tuple)
        self.assertEqual(describe(record, Measures(other)), expected)

    def test_untyped_and_explicit(self):
        model = load("Architectural")
        sample = model.createIfcPropertySingleValue("Depth", None, model.createIfcReal(0.), None)
        labels = Measures(model)
        self.assertIsNone(labels.entry(sample))
        sample.Unit = model.createIfcSIUnit(None, "LENGTHUNIT", None, "METRE")
        self.assertEqual(labels.entry(sample), "m")
        sample.Unit = None
        sample.NominalValue = model.createIfcLengthMeasure(0.)
        self.assertEqual(labels.entry(sample), "mm")
