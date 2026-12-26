"""Read-only vector service adapter. Shapefiles cross the API as WGS84 GeoJSON."""
from codecs import lookup
from io import BytesIO
from math import isfinite
import re
from struct import error as StructError
from zipfile import BadZipFile, ZipFile
from zlib import error as ZlibError

from django.http import HttpResponse, JsonResponse

from .policy import error


class VectorError(ValueError):
    """A diagnostic safe to show to the user, without any service payload."""


def parts(data, limit):
    # Read members in memory only, never extract arbitrary paths or nested archives.
    with ZipFile(BytesIO(data)) as archive:
        files = {}
        for entry in archive.infolist():
            path = entry.filename.lower()
            if path.startswith("__macosx/") or entry.is_dir():
                continue
            if path in files:
                raise VectorError("SHP 压缩包存在重名文件。")
            files[path] = entry
        names = [name[:-4] for name in files if name.endswith(".shp")]
        if len(names) != 1:
            raise VectorError("请在一个 ZIP 中放置一组同名 SHP 文件。")
        result = {}
        for ext in ("shp", "dbf", "prj", "cpg"):
            entry = files.get(names[0] + "." + ext)
            if entry:
                if entry.file_size > limit or entry.flag_bits & 1:
                    raise VectorError("SHP 文件超出读取限制或带有加密。")
                result[ext] = archive.read(entry)
                limit -= len(result[ext])
        return result


def collection(files):
    import shapefile
    from pyproj import CRS, Transformer
    from pyproj.exceptions import ProjError

    wkt = files.get("prj", b"").decode("utf-8-sig").strip()
    if not wkt:
        raise VectorError("SHP 缺少 .prj，无法确定坐标系。")
    if (not re.match(r"(?:GEOGCS|PROJCS|GEOGCRS|PROJCRS|GEODCRS)\s*[\[(]", wkt, re.I)
            or re.search(r"(?:EXTENSION|PARAMETERFILE)\s*[\[(]", wkt, re.I)):
        raise VectorError("SHP 坐标系需要不引用外部文件的地理或投影 WKT。")
    try:
        crs = CRS.from_wkt(wkt)
        transform = Transformer.from_crs(crs, 4326, always_xy=True, allow_ballpark=False, only_best=True)
    except ProjError as e:
        raise VectorError("SHP 坐标系无法转换为 WGS 84。") from e

    options = {"shp": BytesIO(files["shp"])}
    if "dbf" in files:
        name = files.get("cpg", b"").decode("ascii").strip()
        # Without a code page only accept ASCII; do not guess a text encoding.
        if name.isdecimal():
            name = "cp" + name
        try:
            options.update(dbf=BytesIO(files["dbf"]), encoding=lookup(name or "ascii").name)
        except LookupError as e:
            raise VectorError("SHP 的 .cpg 字符编码无法识别。") from e
    features = []
    try:
        with shapefile.Reader(**options) as reader:
            # pyshp iterShapeRecords uses zip without checking length. Never
            # drop surplus shapes or shift properties after a deleted record.
            shapes = reader.iterShapes()
            rows = (zip(shapes, reader.iterRecords(deleted_as_None=True), strict=True)
                    if "dbf" in files else ((s, None) for s in shapes))
            for shape, record in rows:
                if "dbf" in files and record is None:
                    continue
                geom = None
                if shape.shapeType != shapefile.NULL and shape.points:
                    x, y = zip(*shape.points)
                    lon, lat = transform.transform(x, y, errcheck=True)
                    z = getattr(shape, "z", None)
                    shape.points[:] = list(zip(lon, lat, z, strict=True) if z is not None else zip(lon, lat, strict=True))
                    if not all(isfinite(v) for p in shape.points for v in p):
                        raise VectorError("SHP 包含无效坐标。")
                    geom = shape.__geo_interface__
                    # PyShp reclassifies orphan holes as exterior rings. Do not
                    # publish that inferred footprint as a real surface.
                    if shape._errors:
                        geom = None
                props = record.as_dict() if record is not None else None
                features.append({"type": "Feature", "geometry": geom, "properties": props})
    except (VectorError, UnicodeError):
        raise
    except (shapefile.ShapefileException, shapefile.GeoJSON_Error, shapefile.RingSamplingError,
            StructError, ProjError, LookupError, TypeError, OverflowError, ValueError) as e:
        raise VectorError("无法解析 SHP 记录或转换其坐标。") from e
    return {"type": "FeatureCollection", "features": features}


def read_vector(connection, path, protocol, limit):
    def read(filename):
        connection.request("GET", filename)
        with connection.getresponse() as response:
            if response.status != 200:
                kind = filename.rsplit(".", 1)[-1].upper() if protocol == "SHP" else protocol
                raise VectorError(f"{kind} 服务返回 HTTP {response.status}。")
            body = response.read(limit + 1)
            if len(body) > limit:
                raise VectorError("矢量文件超出单次读取限制。")
            return body

    try:
        if protocol != "SHP":
            return HttpResponse(read(path), content_type="application/octet-stream",
                                headers={"Content-Disposition": "attachment"})
        if path.lower().endswith(".zip"):
            files = parts(read(path), limit)
        else:
            # The operator registers this particular set, not a URL template.
            stem = path[:-4] if path.lower().endswith(".shp") else path
            files = {ext: read(stem + "." + ext) for ext in ("shp", "dbf", "prj", "cpg")}
        return JsonResponse(collection(files), json_dumps_params={"allow_nan": False, "separators": (",", ":")})
    except UnicodeError:
        return error("SHP 文字解码失败，请检查 .cpg 和 .dbf 的编码。", 502)
    except (BadZipFile, ZlibError, NotImplementedError, EOFError):
        return error("SHP 压缩包或文件内容无法读取。", 502)
    except VectorError as e:
        return error(str(e), 502)
    except (ValueError, TypeError):
        return error("无法读取矢量服务的响应。", 502)
