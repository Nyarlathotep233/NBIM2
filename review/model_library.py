"""Project model index. Moving or archiving an asset never changes a version or a scene."""
import json
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import ProtectedError
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404

from .models import Asset, ModelPhase, Project
from .policy import error, project_scope


@transaction.atomic
def create_project(**fields):
    project = Project.objects.create(**fields)
    ModelPhase.objects.create(project=project, name="默认阶段", is_default=True)
    return project


def version_info(v):
    result = {"version": v.id, "asset": v.asset_id, "name": v.asset.name, "stats": v.stats}
    if v.source_name is not None:
        result["sourceName"] = v.source_name
    if v.asset.kind != "ifc":
        result["kind"] = v.asset.kind
    return result


def listed(v, *, details=True):
    info = version_info(v)
    if details:
        info.update(phase=v.asset.phase_id, revision=v.asset.revision, created=v.created)
    if v.asset.archived:
        info["archived"] = True
    return info


def phases(project_id):
    return list(ModelPhase.objects.filter(project_id=project_id).order_by("-is_default", "name").values(
        "id", "name", "parent_id", "is_default", "revision"))


def phase_id(project_id, value):
    if value is None:
        return None
    try:
        key = UUID(value)
    except (ValueError, TypeError, AttributeError):
        raise Http404 from None
    return get_object_or_404(ModelPhase, pk=key, project_id=project_id).pk


def named(request):
    try:
        data = json.loads(request.body)
    except (ValueError, UnicodeError):
        return None
    if isinstance(data, dict) and isinstance(data.get("name"), str) and data["name"].strip():
        return data
    return None


def stale():
    return error("当前条目已发生变化，请刷新列表后重试。", 409)


@project_scope("POST")
def add_phase(request, project_id):
    data = named(request)
    if not data:
        return error("请输入阶段名称。", 422)
    parent = phase_id(project_id, data.get("parent_id"))
    try:
        with transaction.atomic():
            model = ModelPhase.objects.create(project_id=project_id, parent_id=parent, name=data["name"])
    except IntegrityError:
        return error("阶段重名或上级已变更。", 409)
    return JsonResponse({"id": model.id, "phases": phases(project_id)}, status=201)


@project_scope("PUT", "DELETE")
def edit_phase(request, project_id, phase_id):
    rows = ModelPhase.objects.filter(project_id=project_id, pk=phase_id)
    phase = get_object_or_404(rows)
    if phase.is_default:
        return error("默认阶段不能改名或移除。", 409)
    if request.headers.get("If-Match") != str(phase.revision):
        return stale()
    current = rows.filter(revision=phase.revision)
    if request.method == "DELETE":
        try:
            if not current.delete()[0]:
                return stale()
        except ProtectedError:
            return error("阶段中还有子阶段或模型，请先移出内容。", 409)
    else:
        data = named(request)
        if not data:
            return error("请输入阶段名称。", 422)
        try:
            with transaction.atomic():
                if not current.update(name=data["name"], revision=phase.revision+1):
                    return stale()
        except IntegrityError:
            return error("该项目已有同名阶段。", 409)
    return JsonResponse({"phases": phases(project_id)})


@project_scope("PUT", "DELETE")
def update_model(request, project_id, asset_id):
    if request.method == "DELETE":
        return change(request, project_id, asset_id, archived=True)
    data = named(request)
    if not data:
        return error("请输入模型名称。", 422)
    patch = {"name": data["name"]}
    if "phase" in data:
        patch["phase_id"] = phase_id(project_id, data["phase"])
    return change(request, project_id, asset_id, **patch)


@project_scope("POST")
def restore_model(request, project_id, asset_id):
    return change(request, project_id, asset_id, archived=False)


def change(request, project_id, asset_id, **patch):
    rows = Asset.objects.filter(project_id=project_id, pk=asset_id, kind__in=("ifc", "gltf"))
    item = get_object_or_404(rows)
    if request.headers.get("If-Match") != str(item.revision):
        return stale()
    if not rows.filter(revision=item.revision).update(**patch, revision=item.revision+1):
        return stale()
    return HttpResponse(status=204)
