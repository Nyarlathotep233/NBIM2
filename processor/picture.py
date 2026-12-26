"""Index unmodified, project-owned images. Radiance decoding belongs to HDRLoader."""
import hashlib
import json
from pathlib import Path
import re
import sys
import warnings

from PIL import Image


def radiance(f):
    # Match HDRLoader's -Y +X layout. It can silently pad truncated RLE with
    # zero pixels, so check packet boundaries before publishing the version.
    info = f.read(65536)
    header = re.search(br"(?m)^[ \t]*-Y[ \t]+(\d+)[ \t]+\+X[ \t]+(\d+)[ \t]*\r?\n", info)
    lines = info[:header.start()].splitlines() if header else []
    if not lines or lines[0] not in (b"#?RADIANCE", b"#?RGBE") or b"FORMAT=32-bit_rle_rgbe" not in lines:
        raise ValueError("Unsupported RGBE orientation or encoding")
    h, w = map(int, header.groups())
    if min(w, h) < 1 or w*h > Image.MAX_IMAGE_PIXELS:
        raise ValueError("Invalid RGBE dimensions")
    f.seek(header.end())
    start = f.read(4)
    if len(start) != 4 or w < 8 or w > 32767 or start[:2] != b"\x02\x02" or start[2] & 128:
        if f.seek(0, 2) != header.end() + 4*w*h:
            raise ValueError("Incomplete RGBE data")
        return w, h
    f.seek(header.end())
    marker = b"\x02\x02" + w.to_bytes(2, "big")
    for _ in range(h):
        if f.read(4) != marker:
            raise ValueError("Invalid scanline")
        remaining = w*4
        while remaining:
            count = f.read(1)[0]
            run = count - 128 if count > 128 else count
            size = 1 if count > 128 else count
            if not 0 < run <= remaining or len(f.read(size)) != size:
                raise ValueError("Incomplete packet")
            remaining -= run
    return w, h


def inspect(path):
    with path.open("rb") as f:
        prefix = f.read(2)
        f.seek(0)
        if prefix == b"#?":
            return "RGBE", *radiance(f)
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(f, formats=("JPEG", "PNG", "WEBP")) as img:
                if getattr(img, "is_animated", False):
                    raise ValueError("Expected a still image")
                img.load()
                return img.format, *img.size


def index(path, folder):
    codec, width, height = inspect(path)
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    stats = {"schema": codec, "width": width, "height": height, "sourceBytes": path.stat().st_size}
    data = json.dumps({"sourceSHA256": digest, **stats}).encode()
    (folder / "image.json").write_bytes(data)
    (folder / "stats.json").write_bytes(json.dumps({**stats, "indexBytes": len(data)}).encode())


if __name__ == "__main__":
    index(Path(sys.argv[1]), Path(sys.argv[2]))
