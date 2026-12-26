"""Project scene directory. Never grant access through possession of a view URL."""
import base64
from io import BytesIO

from django.conf import settings
from django.db.models import Q
from django.db.models.fields.json import KT
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.http import require_GET
from PIL import Image

from .models import Scene
from .policy import error, project_scope

PLAYER = settings.BASE_DIR / "web" / "player"


@require_GET
def player(request):
    # Same shell, controls and renderer as the portable site. Only this server
    # supplies the marker; URL parameters cannot switch the static site online.
    html = (PLAYER / "index.html").read_text("utf-8")
    return HttpResponse(html.replace("<body ", '<body data-source="project" ', 1))


def cards(query, editable):
    if not editable:
        query = query.filter(removed=None)
    return query.annotate(name=KT("document__name"), cover=Q(document__has_key="cover")).values(
        "id", "name", "revision", "updated", "removed", "cover")


def move(request, project_id, scene_id, *, remove=False):
    # Match the listing the editor acted on, including across remove/restore.
    rows = Scene.objects.filter(project_id=project_id, pk=scene_id)
    row = get_object_or_404(cards(rows, True))
    revision = row["revision"]
    if request.headers.get("If-Match") == str(revision):
        now = timezone.now()
        patch = {"removed": now if remove else None, "revision": revision + 1, "updated": now}
        if rows.filter(revision=revision, removed__isnull=remove).update(**patch, update_request=None):
            return JsonResponse({**row, **patch})
    return error("场景已发生变化，请刷新列表后重试。", 409)


def jpeg(data):
    return base64.b64decode(data.partition(",")[2], validate=True)


def valid_cover(data):
    try:
        with Image.open(BytesIO(jpeg(data)), formats=("JPEG",)) as image:
            image.verify()
        return True
    except (OSError, ValueError, Image.DecompressionBombError):
        return False


@project_scope("GET")
def cover(request, project_id, scene_id):
    row = get_object_or_404(Scene.objects.annotate(picture=KT("document__cover")).values("picture"),
                            project_id=project_id, pk=scene_id, removed=None, document__has_key="cover")
    return HttpResponse(jpeg(row["picture"]), content_type="image/jpeg")
