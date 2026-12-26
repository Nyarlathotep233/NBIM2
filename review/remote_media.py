"""Import a project-registered public media file without a general URL proxy."""
from contextlib import contextmanager
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from pathlib import PurePosixPath
from tempfile import TemporaryFile
from time import monotonic
from urllib.parse import unquote

from django.conf import settings
from django.core.files import File

from .ingest import source_kind
from .maps import endpoint


class SourceError(Exception):
    pass


def media_address(address):
    url = endpoint(address)
    name = PurePosixPath(url.path).name
    if source_kind(name) == "gltf":
        name = unquote(name, errors="strict")
        if "/" in name or "\\" in name or any(ord(c) < 32 for c in name):
            raise ValueError("请使用有效的模型文件名。")
    if len(address) > 1024 or len(name) > 255 or source_kind(name) not in ("image", "video", "gltf") or url.path.endswith("/"):
        raise ValueError("请登记完整的 GLB、glTF、FBX 模型、HDR、PNG、JPEG、WebP 图像或 MP4、WebM、Ogg 视频文件地址。")
    return url, name


@contextmanager
def read_media(address):
    # The caller passes the exact stored address, never request data. No
    # redirects, ambient proxies, user credentials or headers from the app.
    try:
        url, name = media_address(address)
    except ValueError as e:
        raise SourceError(str(e)) from e
    connection = HTTPSConnection if url.scheme == "https" else HTTPConnection
    label = {"image": "图像", "video": "视频", "gltf": "模型"}[source_kind(name)]
    source = "图源" if label == "图像" else label + "源"
    conn = connection(url.hostname, url.port, timeout=12)
    with TemporaryFile(dir=settings.LAB) as temp:
        try:
            start = monotonic()
            conn.request("GET", url.path)
            with conn.getresponse() as response:
                if response.status != 200:
                    raise SourceError(f"{source}返回 HTTP {response.status}。")
                expected = response.length
                while chunk := response.read(65536):
                    if temp.tell() + len(chunk) > 1 << 30:
                        raise SourceError(f"{label}超过上传大小上限。")
                    if monotonic() - start > 90:
                        raise SourceError(f"读取{label}超时。")
                    temp.write(chunk)
                if expected is not None and expected != temp.tell():
                    raise SourceError(f"{label}传输不完整。")
        except (OSError, HTTPException) as e:
            raise SourceError(f"{source}连接失败或超时。") from e
        finally:
            conn.close()
        temp.seek(0)
        yield File(temp, name=name)
