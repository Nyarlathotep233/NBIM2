"""Reproduce the public inputs used in the review. See docs/samples.md for credits."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
from urllib.request import urlopen

from processor.ifc import convert
from review.fixtures import SAMPLES

ROOT = Path(os.environ.get("NBIM2_DATA_ROOT", Path(__file__).resolve().parents[1] / ".lab")).resolve()
RAW = "https://raw.githubusercontent.com/"
HUB = RAW + "RWTH-E3D/DigitalHub/36565d529b4dadeca625de2b793d7e16700171e9/"
URLS = {
    "DigitalHub2": HUB + "Version_2/DigitalHub_FM-ARC_v2.ifc",
    "DigitalHub1": HUB + "Version_1/FM_ARC_DigitalHub_v1.ifc",
    "Duplex": ("https://media.githubusercontent.com/media/buildingsmart-community/"
               "Community-Sample-Test-Files/9246c02f479e39f928ce11545f89c9b53023a932/"
               "IFC%202.3.0.1%20%28IFC%202x3%29/Duplex%20Apartment/Duplex_A_20110907.ifc"),
    "Architectural": (RAW + "buildingSMART/Certification-datasets/"
                      "5030f652e85d3e679b392fcb38bfa3328d6d9f79/"
                      "IFC%204.3.2.0%20%28IFC%204.3%20ADD2%29/Simple-Scene/Building-Architecture.ifc"),
}
HASHES = {**SAMPLES, "DigitalHub1": "eff9b18a0a2fce6180d8f25c8cfe0e986d4d2e4a7a3ee69f375a105b20ca593c"}


def obtain(filename, url, digest):
    path = ROOT / "samples" / filename
    if path.exists():
        data = path.read_bytes()
    else:
        with urlopen(url, timeout=90) as response:
            data = response.read()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Input checksum mismatch: {filename}")
    if not path.exists():
        path.parent.mkdir(exist_ok=True, parents=True)
        with path.open("xb") as f:
            f.write(data)
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--sample", choices=URLS)
    parser.add_argument("--inputs-only", action="store_true")
    args = parser.parse_args()
    for name in [args.sample] if args.sample else URLS:
        if name.startswith("DigitalHub"):
            obtain("DigitalHub.LICENSE", HUB + "LICENSE",
                   "232af45af192ff1f35f230333091b2b222b559073e800849cb0f0e11092d924a")
        source = obtain(name + ".ifc", URLS[name], HASHES[name])
        print(name, source.stat().st_size, "SHA-256 OK", flush=True)
        if not args.inputs_only:
            print(convert(source, ROOT / "results" / name), flush=True)
