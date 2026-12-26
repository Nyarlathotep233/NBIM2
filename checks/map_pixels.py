"""Check two independently rendered maps against their ordered composites."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image


def linear(v):
    t = v / 255
    return np.where(t < .04045, t / 12.92, ((t + .055) / 1.055) ** 2.4)


def srgb(t):
    return np.where(t < .0031308, 12.92 * t, 1.055 * t ** (1 / 2.4) - .055) * 255


def check(root):
    def read(key):
        with Image.open(root / (key + ".png")) as image:
            return np.asarray(image.convert("RGB")).astype(float)

    dry, water = read("land"), read("sea")
    y, x = np.indices(dry.shape[:2])
    # Compare the common area, excluding the polar cap missing from Web Mercator.
    # Check that area separately: the lower EPSG:4326 layer must remain visible.
    mask = (np.max(np.abs(dry - water), axis=-1) > 45) & ((y - 360) ** 2 + (x - 480) ** 2 < 245 ** 2)
    polar = (np.max(np.abs(dry - [20,37,54]),axis=-1) < 2) & (water.min(axis=-1) > 90)
    assert polar.any()
    assert np.max(np.abs(read("below") - water)[polar]) < 6
    print(root.name, mask.sum(), "distinct pixels")
    assert mask.sum() > 100000
    mix = srgb((linear(dry) + linear(water)) * .5)
    for subject, reference in (("above", water), ("below", dry), ("mix", mix)):
        diff = np.abs(read(subject) - reference).max(axis=-1)[mask]
        good = (diff <= 2).mean()
        print(subject, f"{good:.4%} within 2 levels, max {diff.max():.2f}")
        assert good > .999


if __name__ == "__main__":
    for name in ("webgpu", "webgl2"):
        check(Path(".lab/evidence") / sys.argv[1] / name)
