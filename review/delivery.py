"""An authorized static website snapshot. Only include referenced, published files."""
import json
from ntpath import isreserved
from pathlib import Path
from tempfile import TemporaryFile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from django.conf import settings
from django.http import FileResponse

from processor.tileset import tile_contents
from .models import Version
from .policy import error

MEDIA = {"RGBE": "hdr", "JPEG": "jpg", "PNG": "png", "WEBP": "webp",
         "MP4": "mp4", "WEBM": "webm", "OGG": "ogv"}


def write_tiles(archive, version):
    # A URI valid inside SQLite is not necessarily safe as an extracted file.
    seen = set()
    for key, data in tile_contents(Path(version.mesh.path)):
        if (key.casefold() in seen or Path(key).suffix.lower() not in {".json", ".b3dm", ".i3dm", ".glb"} or
                any(c in '<>:"\\|?*' or ord(c) < 32 for c in key) or
                any(part in ("", ".", "..") or isreserved(part)
                    for part in key.split("/"))):
            raise ValueError("瓦片名称无法安全解包，请检查路径及大小写冲突。")
        seen.add(key.casefold())
        archive.writestr(f"tilesets/{version.id}/{key}", data)
    if "tileset.json" not in seen:
        raise ValueError("图层缺少 tileset.json。")


def site(archive, versions, scene):
    sdk = settings.DIST / "esm"
    if not all((sdk / entry).is_file() for entry in ("sdk.js", "player.js", ".vite/license.md")):
        raise FileNotFoundError
    # No user-controlled strings in HTML, scripts, download names or media paths.
    for page in ("index.html", "player.css", "note.css"):
        archive.write(settings.BASE_DIR / "web" / "player" / page, page)
    for entry in sdk.iterdir():
        if entry.suffix in {".js", ".wasm"} and entry.is_file():
            archive.write(entry, "sdk/" + entry.name)
    archive.write(sdk / ".vite" / "license.md", "sdk/license.md")
    catalog = {}
    for v in versions:
        prefix = f"versions/{v.id}/"
        kind = v.asset.kind
        if kind == "ifc":
            archive.write(v.mesh.path, prefix + "geometry.glb")
            archive.write(v.metadata.path, prefix + "objects.json")
        elif kind == "gltf":
            archive.write(v.mesh.path, prefix + "asset.glb")
            archive.write(v.metadata.path, prefix + "structure.json")
        elif kind in ("image", "video"):
            kind = MEDIA[v.stats["schema"]]
            archive.write(v.original.path, prefix + "source." + kind, ZIP_STORED)
        elif kind == "tiles":
            write_tiles(archive, v)
        else:
            raise ValueError("无法打包此类资源。")
        catalog[str(v.id)] = kind
    info = {"format": "nbim2.delivery/1", "versions": catalog}
    for name, data in (("bundle.json", info), ("scene.json", scene)):
        archive.writestr(name, json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


def download(project_id, resources, document):
    if document.get("spatial", {}).get("maps"):
        return error("场景引用了项目地图服务，独立包无法离线读取。请在副本中移除这些图层后再导出。", 422)
    versions = list(Version.objects.filter(asset__project_id=project_id, id__in=resources).select_related("asset"))
    if len(versions) != len(resources):
        return error("引用的资源不在当前项目中。", 404)
    # Finish the central directory before HTTP 200. A missing file or failed
    # write must not produce a seemingly valid partial download.
    temp = TemporaryFile(dir=settings.LAB)
    try:
        with ZipFile(temp, "w", ZIP_DEFLATED, compresslevel=1) as archive:
            site(archive, versions, document)
        temp.seek(0)
        return FileResponse(temp, as_attachment=True, filename="NBIM2.zip", content_type="application/zip")
    except ValueError as exc:
        temp.close()
        return error(str(exc), 422)
    except FileNotFoundError:
        temp.close()
        return error("缺少浏览程序或资源文件，未生成独立包。", 500)
    except Exception:
        temp.close()
        raise
