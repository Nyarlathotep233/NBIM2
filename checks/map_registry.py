"""Install the local verification endpoints in one local project."""
from uuid import UUID
import os
import sys

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "review.settings")

import django
django.setup()

from django.core.management import call_command
from review.models import Scene


if __name__ == '__main__':
    value = UUID(sys.argv[1])
    project = Scene.objects.get(id=value).project_id if "--scene" in sys.argv else value
    if "--vectors" in sys.argv:
        for protocol, path, name in (
            ("GEOJSON", "manhattan.geojson", "曼哈顿 · 建筑轮廓"),
            ("GEOJSON", "blocks.geojson", "下城 · 街区"),
            ("SHP", "parks.zip", "下城 · 公园"),
            ("SHP", "streets", "下城 · 道路中心线"),
            ("KML", "monuments.kml", "下城 · 纪念物")
        ):
            call_command("register_map", str(project), protocol, "http://127.0.0.1:7455/" + path, name, verbosity=0)
    for protocol, path, name in (
        ("WMS", "wms", "Natural Earth · 图像"),
        ("WMTS", "service", "Natural Earth · 矩阵"),
        ("TMS", "tms/1.0.0/oceans/mercator", "Natural Earth · 海陆"),
    ):
        call_command("register_map", str(project), protocol, "http://127.0.0.1:7451/" + path, name, verbosity=0)
    if "--terrain" in sys.argv:
        version = "-version" if "--version" in sys.argv else ""
        call_command("register_map", str(project), "TERRAIN", "http://127.0.0.1:7452/alps" + version,
                     "阿尔卑斯山 · ETOPO 2022", verbosity=0)
    if "--imagery" in sys.argv:
        for protocol, path in (("WMS", "wms"), ("WMTS", "service"), ("TMS", "tms/1.0.0/alps/geographic")):
            call_command("register_map", str(project), protocol, "http://127.0.0.1:7454/" + path,
                         "Sentinel-2 · Contains modified Copernicus Sentinel data 2023", verbosity=0)
