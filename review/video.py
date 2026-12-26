"""Serve a pinned video in a project, including native browser playback and seeking."""
import re
from django.http import FileResponse, HttpResponse, StreamingHttpResponse

TYPES = {"MP4": "video/mp4", "WEBM": "video/webm", "OGG": "video/ogg"}


def portion(file, start, length):
    with file.open("rb") as raw:
        raw.seek(start)
        while length:
            data = raw.read(min(length, 65536))
            if not data:
                raise OSError("Incomplete video")
            yield data
            length -= len(data)


def play(request, version):
    file = version.original
    mime = TYPES[version.stats["schema"]]
    size = file.size
    # Ignore unrecognized units / multipart requests (send a complete 200).
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", request.headers.get("Range", "").strip(), re.I)
    if match and any(match.groups()) and "If-Range" not in request.headers:
        start, end = match.groups()
        first = int(start) if start else max(0, size - int(end))
        last = min(size - 1, int(end)) if start and end else size - 1
        if last < first:
            response = HttpResponse(status=416)
            response["Content-Range"] = f"bytes */{size}"
        else:
            length = last - first + 1
            response = StreamingHttpResponse(portion(file, first, length), content_type=mime, status=206)
            response["Content-Range"] = f"bytes {first}-{last}/{size}"
            response["Content-Length"] = str(length)
    else:
        response = FileResponse(file.open("rb"), content_type=mime)
    response["Accept-Ranges"] = "bytes"
    return response
