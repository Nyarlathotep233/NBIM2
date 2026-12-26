"""Project-scoped access to operator-registered, read-only map services."""
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from gzip import GzipFile
from io import BytesIO
import re
import zlib
from urllib.parse import unquote, urlencode, urlsplit

from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404

from .models import MapService
from .policy import error, project_scope

VECTOR_FORMATS = ("GEOJSON", "SHP", "KML")


def endpoint(value):
    url = urlsplit(value)
    if (not url.hostname or url.username is not None or url.password is not None or
            url.query or url.fragment or not value.isascii() or
            any(c.isspace() or c in "\\?#" for c in value) or url.port == 0 or
            not (url.scheme == "https" or url.scheme == "http" and url.hostname == "127.0.0.1")):
        raise ValueError("请指定不含凭据、参数或片段的 HTTPS 地址，或本机 127.0.0.1 的 HTTP 服务。")
    return url


def tile_entry(value):
    url = endpoint(value)
    name = unquote(url.path.rsplit("/", 1)[-1], errors="strict")
    if (len(value) > 1024 or len(name) > 255 or not name.lower().endswith(".json") or
            "/" in name or "\\" in name or any(ord(c) < 32 for c in name)):
        raise ValueError("请指定 3D Tiles 服务入口 JSON 的完整地址。")
    return name


def operation(protocol, params, part):
    if protocol in VECTOR_FORMATS:
        if params or part:
            raise ValueError("矢量服务只允许读取登记的文件。")
        return "", True
    if protocol == "TERRAIN":
        if part == "layer.json" and not params:
            return "/" + part, True
        if not re.fullmatch(r"[0-9]{1,2}/[0-9]{1,10}/[0-9]{1,10}\.terrain", part):
            raise ValueError("地形瓦片地址不正确。")
        if set(params) - {"v", "extensions"} or (
                "extensions" in params and params.getlist("extensions") != ["metadata"]):
            raise ValueError("地形瓦片扩展参数不正确。")
        if "v" in params and (len(params.getlist("v")) != 1 or
                              not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}", params["v"])):
            raise ValueError("地形瓦片版本参数不正确。")
        return "/" + part + ("?" + params.urlencode() if params else ""), False
    if protocol == "TMS":
        if params or part and not re.fullmatch(r"\d{1,2}/\d{1,10}/\d{1,10}\.(?:png|jpe?g|webp)", part):
            raise ValueError("TMS 瓦片地址不正确。")
        return "/" + part if part else "", not part
    if part or protocol not in {"WMS", "WMTS"} or params.get("SERVICE") != protocol:
        raise ValueError("不支持的地图请求。")
    if any(len(v) != 1 for _, v in params.lists()):
        raise ValueError("地图参数重复。")
    request = params.get("REQUEST")
    fields = {"SERVICE", "VERSION", "REQUEST"}
    if request == "GetCapabilities":
        pass
    elif protocol == "WMS" and request == "GetMap":
        fields.update(("LAYERS", "CRS", "SRS", "BBOX", "WIDTH", "HEIGHT", "FORMAT", "STYLES", "TRANSPARENT"))
        if params.get("WIDTH") != "256" or params.get("HEIGHT") != "256":
            raise ValueError("底图图块需要 256×256 像素。")
    elif protocol == "WMTS" and request == "GetTile":
        fields.update(("LAYER", "STYLE", "TILEMATRIXSET", "TILEMATRIX", "TILEROW", "TILECOL", "FORMAT"))
    else:
        raise ValueError("仅支持读取地图能力、图像和瓦片。")
    if set(params) - fields or "FORMAT" in params and params["FORMAT"] not in FORMATS:
        raise ValueError("地图请求参数或图像格式不受支持。")
    return "?" + urlencode(params.dict()), request == "GetCapabilities"


FORMATS = {"image/png", "image/jpeg", "image/webp"}
LIMIT = 8 * 1024 * 1024


@project_scope("POST")
def find_map(request, project_id):
    # Lookup only. Never connect to an author-supplied address or put it in
    # access logs. One endpoint may serve several registered OGC protocols.
    value = request.POST.get("url", "")
    try:
        endpoint(value)
    except ValueError:
        return error("请使用不含凭据、参数和片段的已登记服务地址。", 400)
    services = MapService.objects.filter(project_id=project_id, endpoint=value).exclude(protocol="3DTILES")
    matches = list(services.values("id", "name", "protocol"))
    if not matches:
        return error("当前项目未登记该地图服务地址。", 404)
    return JsonResponse({"maps": matches})


@project_scope("GET")
def read_map(request, project_id, service_id, part=""):
    source = get_object_or_404(MapService, project_id=project_id, id=service_id)
    try:
        url = endpoint(source.endpoint)
        suffix, descriptor = operation(source.protocol, request.GET, part)
    except ValueError as e:
        return error(str(e), 400)

    # No proxy environment, redirect, cookies, referrer, authorization or
    # service-provided URLs. Only this project's fixed origin and route.
    connection = HTTPSConnection if url.scheme == "https" else HTTPConnection
    conn = connection(url.hostname, url.port, timeout=12)
    try:
        path = url.path.rstrip("/") if part else url.path or "/"
        if source.protocol in VECTOR_FORMATS:
            from .vectors import read_vector
            return read_vector(conn, path, source.protocol, LIMIT)
        mesh = source.protocol == "TERRAIN" and not descriptor
        ext = ";extensions=metadata" if mesh and "extensions" in request.GET else ""
        headers = {"Accept": f"application/vnd.quantized-mesh{ext},application/octet-stream;q=0.9",
                   "Accept-Encoding": "gzip"} if mesh else {}
        conn.request("GET", path + suffix, headers=headers)
        with conn.getresponse() as response:
            if response.status != 200:
                return error(f"地图服务返回 HTTP {response.status}。", 502)
            kind = response.headers.get_content_type()
            if mesh:
                if kind not in {"application/vnd.quantized-mesh", "application/octet-stream"}:
                    return error("地形服务未返回量化网格。", 502)
            elif not descriptor and kind not in FORMATS:
                return error("地图服务未返回图像。", 502)
            body = response.read(LIMIT + 1)
            if mesh and len(body) <= LIMIT and (response.headers.get("Content-Encoding") == "gzip" or
                                               body.startswith(b"\x1f\x8b")):
                try:
                    with GzipFile(fileobj=BytesIO(body), mode="rb") as stream:
                        body = stream.read(LIMIT + 1)
                except (OSError, EOFError, zlib.error):
                    return error("地形瓦片 gzip 数据损坏。", 502)
            if len(body) > LIMIT:
                return error("地图服务响应超过单次读取上限。", 502)
    except (OSError, HTTPException):
        return error("地图服务连接失败或超时。", 502)
    finally:
        conn.close()
    if descriptor:
        return HttpResponse(body, content_type="application/octet-stream",
                            headers={"Content-Disposition": "attachment"})
    return HttpResponse(body, content_type=kind)
