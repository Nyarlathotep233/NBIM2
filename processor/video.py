"""Index a local browser video without transcoding, loading playlists or fetching sources."""
from hashlib import file_digest
import json
from math import isfinite
from pathlib import Path
import subprocess
import sys

FORMATS = {"mov,mp4,m4a,3gp,3g2,mj2": "MP4", "matroska,webm": "WEBM", "ogg": "OGG"}


def index(source, folder, probe):
    # Restrict libavformat to the three local demuxers. MOV external data references
    # are disabled by default. The parent resolves the executable outside this job.
    result = subprocess.run([probe, "-v", "error", "-protocol_whitelist", "file",
                             "-format_whitelist", ",".join(FORMATS), "-select_streams", "V:0",
                             "-show_entries", "format=format_name,duration:stream=codec_name,width,height",
                             "-of", "json", str(source)], check=True, stdout=subprocess.PIPE)
    meta = json.loads(result.stdout)
    stream = meta["streams"][0]
    container = meta["format"]
    schema = FORMATS[container["format_name"]]
    if stream["width"] <= 0 or stream["height"] <= 0:
        raise ValueError("No video dimensions")
    with source.open("rb") as f:
        head = f.read(4096)
        if (schema == "WEBM" and b"webm" not in head) or (schema == "MP4" and head[4:8] != b"ftyp"):
            raise ValueError("Not a WebM or MP4 video")
        f.seek(0)
        digest = file_digest(f, "sha256").hexdigest()
    info = dict(schema=schema, width=stream["width"], height=stream["height"], codec=stream["codec_name"])
    if "duration" in container:
        seconds = float(container["duration"])
        if isfinite(seconds) and seconds >= 0:
            info["duration"] = seconds
    length = (folder / "video.json").write_bytes(json.dumps(dict(info, sourceSHA256=digest)).encode())
    (folder / "stats.json").write_bytes(json.dumps(dict(info, sourceBytes=source.stat().st_size,
                                                       indexBytes=length)).encode())


if __name__ == "__main__":
    index(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
