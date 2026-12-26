"""Optional, larger public samples. Source provenance in docs/samples.md."""
from argparse import ArgumentParser
from hashlib import file_digest
import json
from shutil import copyfileobj
from uuid import uuid4
from zipfile import ZipFile

from checks.samples import ROOT, RAW, HUB, URLS, obtain
from processor.glb import pack_asset
from processor.ifc import convert

GNI = "https://zenodo.org/api/records/19722012/files/"
ASSETS = RAW + "KhronosGroup/glTF-Sample-Assets/6927e3f720516e33929f0361d564a2c075f4b3d2/Models/"
GLBS = {
    "ABeautifulGame": ("35b650cc930a9c86de184f28e973e5122e26a0c20b88175e7c362e1faf97596b",
                       "bd7133b4b322aae97c589b8839dae8155ad2546acb35ae32a127e722a959d007"),
    "SheenChair": ("7bbb705e0532711b80a512161da64ab0f2a719412121daf24b8177bdbdbaca7a",
                   "f0af2a2b102d28d540236306ae19f8fb36842df76bd38cf76f063f9bd2853399"),
    "AnimatedMorphCube": ("b872b016a274f02a0060117976150b1180f4090aa5042e1b5861d5d178d0971d",
                          "214ee56160a50dbf22543a1d66dbf860986e87f0efac3d89feac1359d0e6aeab"),
    "Fox": ("cf767a7943b12f3af0ea14a1b18947a45ed7a03c3e722678df33854d97df0f88",
            "d97044e701822bac5a62696459b27d7b375aada5de8574ed4362edbba94771f7"),
}
MODELS = {
    "model_1_arc": "3f2fc7e97f7cce4cad479084aeb312d4ada17e60c77ff25d5bdc8c978c177412",
    "model_5_arc": "2afc5b27c3bc81fb1e20499559d36039474599c8cd0f556b8e5d323c5c1582ca",
    "model_5_structure": "491a65a6c9c33290900c78ec011af566ee2727f021e2d7900223a23d4f707fbe",
    "model_6_arc": "7850c4d909b41dc439feed2e76ffe507c0b472b04513b1ede9e1deec90c503c1",
}


def services():
    obtain("DigitalHub.LICENSE", HUB + "LICENSE",
           "232af45af192ff1f35f230333091b2b222b559073e800849cb0f0e11092d924a")
    obtain("DigitalHubVent.ifc", HUB + "Version_2/DigitalHub_FM-LFT_v2.ifc",
           "c0a1807875957c4154d45d14a3b5ed480dd3178a5bdc3262302a7eccf76d5cb1")
    obtain("Building-Hvac.ifc", URLS["Architectural"].replace("Building-Architecture", "Building-Hvac"),
           "22891586f153793d098811caec8a510cd404f6c2f1979fb329eeeebc3f475642")


def videos():
    base = RAW + "mdn/interactive-examples/13024db581b08fae11a0ca229497198b9b0534e7/live-examples/media/cc0-videos/"
    for name, digest in {
        "flower.mp4": "0cd83d944a6ca7822b4a8306cecc60a36e859b041f6702c6a1ad9ead78924451",
        "flower.webm": "c6f8a348953395598a9a73b9bab1676436410797bce9f398f4be1531d6e76dda",
    }.items():
        print(obtain("videos/" + name, base + name, digest))


def images():
    base = "https://dl.polyhaven.org/file/ph-assets/"
    items = {
        "kloofendal_48d_partly_cloudy_puresky_1k.hdr": "fd94c84997b8a3c353b62c2125a9b44e19509956986a126e472684432a02d798",
        "ferndale_studio_07_1k.hdr": "77807b818b4f0985abde94e203b2dc1586dad535ee294a0d0f1f0d4754d2e54d",
        "kloppenheim_06_puresky_1k.hdr": "206c67e3a1b992282821cf06662bdd69bbb4915c1c4444a66338a40d6a7d4e34",
        "mud_cracked_dry_03_diff_1k.jpg": "b49e3d76bbb142c30ce938327f42ffdfd465429dd694fb5c2b731de08d7f6310",
        "mud_cracked_dry_03_nor_gl_1k.jpg": "f9fc5aa9b9e9c5d67cc77f9f6e95bdddcc6abe97400300603721f1dff4171e69",
    }
    for name, digest in items.items():
        folder = "HDRIs/hdr/1k/" if name.endswith(".hdr") else "Textures/jpg/1k/mud_cracked_dry_03/"
        print(obtain("images/" + name, base + folder + name, digest))
    name = "empty_workshop_4k.hdr"
    print(obtain("images/" + name, base + "HDRIs/hdr/4k/" + name,
                 "2cb701b87912452d8de97a261edec8c6b76e05f3dfe65366d119bcebd1b765e5"))


def glb(name):
    url = ASSETS + name + "/"
    readme, model = GLBS[name]
    obtain(name + ".md", url + "README.md", readme)
    return obtain(name + ".glb", url + "glTF-Binary/" + name + ".glb", model)


def gni(name):
    obtain("GNI/LICENSE", GNI + "LICENSE/content",
           "ffc021579fb3980648f336647a36595ee2999e4c579d4d7adf885ca82290e6d2")
    obtain("GNI/README.md", GNI + "README.md/content",
           "21e2b52c0211076f59d94bb8b0638acbbdf8739df2811039b5be44c0a3f33284")
    archive = obtain("GNI/2026_BIMprojects.zip", GNI + "2026_BIMprojects.zip/content",
                     "72aa9c584d1ccbc8ccc69dccbb32d91047cc15cc2631f4a6fcac3bef89e34781")
    path = archive.parent / (name + ".ifc")
    if not path.exists():
        with ZipFile(archive) as z, z.open("2026_BIMprojects/" + path.name) as src, path.open("xb") as dest:
            copyfileobj(src, dest)
    with path.open("rb") as f:
        if file_digest(f, "sha256").hexdigest() != MODELS[name]:
            raise ValueError("IFC checksum mismatch")
    return path


def pack(name, source, folder):
    # Local test asset only. Its independent version is not an external identifier.
    index = (folder / "objects.json").read_bytes()
    if json.loads(index)["sourceSHA256"] != MODELS[name]:
        raise ValueError("IFC and output versions differ")
    stats = json.loads((folder / "stats.json").read_bytes())
    info = dict(asset=str(uuid4()), version=str(uuid4()), name=source.name, stats=stats)
    data = pack_asset((folder / "geometry.glb").read_bytes(), info, index)
    with (folder / "asset.glb").open("xb") as f:
        f.write(data)
    print(stats, "asset bytes:", len(data))


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("name", choices=[*MODELS, *GLBS, "images", "videos", "services"])
    parser.add_argument("--convert", action="store_true")
    parser.add_argument("--pack", action="store_true")
    args = parser.parse_args()
    if args.name == "services":
        services()
    elif args.name == "images":
        images()
    elif args.name == "videos":
        videos()
    elif args.name in GLBS:
        print(glb(args.name))
    else:
        source = gni(args.name)
        print(source, flush=True)
        folder = ROOT / "results" / ("GNI-" + args.name)
        if args.convert:
            print(convert(source, folder))
        if args.pack:
            pack(args.name, source, folder)
