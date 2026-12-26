"""The local trial and managed organizations share the same project APIs, not identities or stores."""
import hashlib
import json
from copy import deepcopy
import math
from pathlib import Path
from uuid import UUID, uuid4, uuid5

from django.conf import settings
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import F
from django.db.models.fields.json import KT
from django.http import FileResponse, Http404, HttpResponse, JsonResponse, StreamingHttpResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import include, path
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_GET, require_POST
from django.views.static import serve
from django.utils import timezone
from jsonschema import Draft202012Validator, FormatChecker
from processor.glb import editable_nodes, stream_asset
from processor.tileset import read_tile, read_tiles

from . import delivery, ingest, model_library, scenes as library

from .fixtures import SAMPLES
from .label_card import check_card
from .maps import find_map, read_map, tile_entry
from .model_library import version_info
from .models import (Asset, Conversion, DisplayTemplate, MapService, MaterialPreset, MediaSource, Membership,
                     Project, RecoveryPoint, Scene, Tenant, Version)
from .remote_media import SourceError, media_address, read_media
from .video import play
from .policy import error, project_scope, public_member

DIST = settings.DIST
VALIDATE = Draft202012Validator(json.loads(Path(__file__).with_name("scene.schema.json").read_bytes()),
                                format_checker=FormatChecker())
PRIMITIVES = json.loads(Path(__file__).with_name("primitives.json").read_bytes())
MATERIAL = VALIDATE.evolve(schema={"$ref": "#/$defs/material", "$defs": VALIDATE.schema["$defs"]})


def display_validators():
    # Same definitions as scene read/write. A widget template omits scene
    # identities, visibility and target set; these belong to the new placement.
    defs = VALIDATE.schema["$defs"]
    widget = deepcopy(defs["widget"])
    for part in [widget, *widget["oneOf"]]:
        for field in ("id", "visible", "subscene", "scope"):
            part["properties"].pop(field, None)
            if field in part.get("required", ()):
                part["required"].remove(field)
    return {
        "widget": VALIDATE.evolve(schema={**widget, "$defs": defs}),
        "label": VALIDATE.evolve(schema={**defs["label"]["properties"]["card"], "$defs": defs}),
    }


DISPLAY = display_validators()


def scene_info(s):
    return {"id": s.id, "revision": s.revision, "document": s.document}


@require_GET
def session(request):
    result = {"csrf": get_token(request), "projects": []}
    if settings.PUBLIC_HOST and not settings.MANAGED:
        result["teamLogin"] = True
    shared = public_member()
    if shared is not None:
        result["publicTrial"] = True
        result["projects"] = [{"project_id": shared.project_id, "edit": shared.edit}]
        return JsonResponse(result)
    details = {}
    if settings.MANAGED:
        result["managed"] = True
        details["name"] = F("project__name")
    if request.user.is_authenticated:
        access = Membership.current().filter(user=request.user)
        result["projects"] = list(access.values("project_id", "edit", **details))
    return JsonResponse(result)


def sample_version(project_id, sample):
    source = settings.LAB / "samples" / (sample + ".ifc")
    with source.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != SAMPLES[sample]:
            raise ValueError("Invalid public sample")
    # An old workspace can have renamed or versioned the original model.
    # Reuse only an exact, active source, not its name or latest version.
    candidates = Version.objects.filter(asset__project_id=project_id, asset__kind="ifc",
                                        asset__archived=False, stats__sourceBytes=source.stat().st_size)
    for version in candidates.select_related("asset").order_by("created"):
        with version.original.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() == SAMPLES[sample]:
                return version
    return ingest.public_version(project_id, sample)


@project_scope("POST")
def open_sample(request, project_id, sample):
    if sample not in SAMPLES:
        return error("未找到该公开样本。", 404)
    try:
        with transaction.atomic():
            version = sample_version(project_id, sample)
    except (OSError, ValueError, KeyError):
        return error("样本处理结果缺失或与原件不符。", 422)
    return JsonResponse(version_info(version))


@require_POST
def create_space(request):
    if public_member() is not None:
        return error("已启用公共体验空间，请刷新首页。", 409)
    if request.user.is_authenticated:
        return error("当前窗口已有独立工作区。", 409)
    sample = request.POST.get("sample")
    if sample != "empty" and sample not in SAMPLES:
        return error("未找到该公开样本。", 404)
    try:
        with transaction.atomic():
            user = User.objects.create_user(username=uuid4().hex)
            project = model_library.create_project(tenant=Tenant.objects.create())
            Membership.objects.create(project=project, user=user, edit=True)
            v = sample_version(project.id, sample) if sample != "empty" else None
    except (OSError, ValueError, KeyError):
        return error("样本处理结果缺失或与原件不符。", 422)
    login(request, user)
    return JsonResponse({"project": project.id, "csrf": get_token(request),
                         "model": version_info(v) if v else None}, status=201)


@project_scope("GET")
def workspace(request, project_id):
    versions = Version.objects.filter(asset__project_id=project_id).select_related("asset").order_by("created")
    def info(v):
        return model_library.listed(v, details=request.GET.get("index") == "catalog")

    data = {"models": [info(v) for v in versions if v.asset.kind == "ifc"],
            "graphics": [info(v) for v in versions if v.asset.kind == "gltf"],
            "images": [version_info(v) for v in versions if v.asset.kind == "image"],
            "videos": [version_info(v) for v in versions if v.asset.kind == "video"],
            "tilesets": [version_info(v) for v in versions if v.asset.kind == "tiles"],
            "maps": list(MapService.objects.filter(project_id=project_id).exclude(protocol="3DTILES").values("id", "protocol", "name"))}
    tile_services = list(MapService.objects.filter(project_id=project_id, protocol="3DTILES").values("id", "name"))
    if tile_services:
        data["tileServices"] = tile_services
    if request.membership.edit:
        files = MediaSource.objects.filter(project_id=project_id)
        model_sources = [{"id": s.id, "name": media_address(s.endpoint)[1]}
                         for s in files if ingest.source_kind(s.endpoint) == "gltf"]
        if model_sources:
            data["modelSources"] = model_sources
    if request.GET.get("index") == "catalog":
        data["phases"] = model_library.phases(project_id)
    if request.GET.get("index") == "assets":
        return JsonResponse(data)
    scenes = Scene.objects.filter(project_id=project_id).order_by("-updated")
    if request.GET.get("index") == "catalog":
        data["scenes"] = list(library.cards(scenes, request.membership.edit))
    else:
        data["scenes"] = [scene_info(s) for s in scenes.filter(removed=None)]
    return JsonResponse(data)


@project_scope("POST")
def upload(request, project_id):
    file = request.FILES.get("file")
    sources = [key for key in ("imageUrl", "videoUrl", "tilesService", "tilesUrl", "modelSource", "modelUrl")
               if key in request.POST]
    if len(sources) > 1 or file and sources:
        return error("请分别导入文件或服务地址。", 400)
    if sources and sources[0] in ("tilesService", "tilesUrl"):
        services = MapService.objects.filter(project_id=project_id, protocol="3DTILES")
        try:
            service = (services.filter(pk=UUID(request.POST["tilesService"])) if "tilesService" in request.POST
                       else services.filter(endpoint=request.POST["tilesUrl"])).first()
        except ValueError:
            service = None
        if not service:
            return error("该 3D Tiles 服务未在本项目登记。", 404)
        return receive(request, project_id, None, service)
    if sources and sources[0] in ("modelSource", "modelUrl"):
        files = MediaSource.objects.filter(project_id=project_id)
        try:
            source = (files.filter(pk=UUID(request.POST["modelSource"])) if "modelSource" in request.POST
                      else files.filter(endpoint=request.POST["modelUrl"])).first()
        except ValueError:
            source = None
        if not source or ingest.source_kind(source.endpoint) != "gltf":
            return error("该模型地址未在本项目登记。", 404)
        return receive(request, project_id, None, model_source=source)
    if sources:
        kind, label = ("video", "视频") if "videoUrl" in request.POST else ("image", "图像")
        source = MediaSource.objects.filter(project_id=project_id, endpoint=request.POST[kind+"Url"]).first()
        if source is None or ingest.source_kind(source.endpoint) != kind:
            return error(f"该{label}地址未在本项目登记。", 404)
        try:
            with read_media(source.endpoint) as media:
                return receive(request, project_id, media)
        except SourceError as e:
            return error(str(e), 502)
    return receive(request, project_id, file)


def receive(request, project_id, file, service=None, model_source=None):
    if service:
        name, kind = tile_entry(service.endpoint), "tiles"
    elif model_source:
        name, kind = media_address(model_source.endpoint)[1], "gltf"
    else:
        name = file.name if file else ""
        kind = ingest.source_kind(name)
    if not kind:
        return error("请选择 IFC、GLB、glTF、FBX、模型或 3D Tiles ZIP、HDR、PNG、JPEG、WebP 图像或 MP4、WebM、Ogg 视频。", 400)
    target = request.POST.get("asset")
    try:
        kinds = ("tiles", "gltf", "ifc") if kind == "archive" else (kind,)
        asset = get_object_or_404(Asset, id=UUID(target), project_id=project_id, kind__in=kinds) if target else None
    except ValueError:
        raise Http404
    job = Conversion(project_id=project_id, submitted_by=request.user, asset=asset,
                     name=name, model_source_id=model_source.id if model_source else None,
                     tiles_service_id=service.id if service else None)
    if request.POST.get("phase") and not asset:
        job.requested_phase = model_library.phase_id(project_id, request.POST["phase"])
    folder = ingest.prepare(project_id, job.id)
    if file:
        with (folder / ingest.source_file(file.name)).open("xb") as f:
            for chunk in file.chunks():
                f.write(chunk)
    if any(p.strip() == "respond-async" for p in request.headers.get("Prefer", "").lower().split(",")):
        with transaction.atomic():
            job.save()
            job.task_id = ingest.convert.enqueue(str(job.id)).id
            job.save(update_fields=["task_id"])
        response = JsonResponse(ingest.state(job), status=202)
        response["Location"] = request.path.rsplit("/", 1)[0] + f"/imports/{job.id}"
        response["Preference-Applied"] = "respond-async"
        return response
    # Existing clients without Prefer keep the synchronous publication contract.
    job.save()
    try:
        version_id = ingest.convert.call(str(job.id), timeout=300)
    except (ingest.Expired, ingest.PermissionLost, ingest.BadInput, ingest.MissingProbe) as exc:
        return error(*ingest.failure(type(exc).__name__, job.name))
    v = Version.objects.select_related("asset").get(pk=version_id, asset__project_id=project_id)
    return JsonResponse(version_info(v), status=201)


def own_jobs(request, project_id):
    return Conversion.objects.filter(project_id=project_id, submitted_by=request.user,
                                     task_id__isnull=False).select_related("published__asset")


@project_scope("GET")
def imports(request, project_id):
    jobs = own_jobs(request, project_id).order_by("-created")
    return JsonResponse({"imports": [ingest.state(j) for j in jobs]})


@project_scope("GET")
def progress(request, project_id, job_id):
    job = get_object_or_404(own_jobs(request, project_id), pk=job_id)
    data = ingest.state(job)
    if job.published_id:
        data["model"] = version_info(job.published)
    return JsonResponse(data)


@project_scope("POST")
def cancel(request, project_id, job_id):
    jobs = own_jobs(request, project_id)
    before = ingest.state(get_object_or_404(jobs, pk=job_id))
    if before["state"] == "failed":
        return error(before["error"], 409)
    jobs.filter(pk=job_id, published__isnull=True).update(cancelled=True)
    job = get_object_or_404(jobs, pk=job_id)
    if job.published_id:
        return error("版本已发布，无法取消。", 409)
    return JsonResponse(ingest.state(job))


@gzip_page
def object_index(request, metadata):
    # Only immutable IFC metadata, after the membership and version checks.
    return FileResponse(metadata.open("rb"), content_type="application/json")


@project_scope("GET")
def file_part(request, project_id, version_id, part):
    v = get_object_or_404(Version.objects.select_related("asset"), id=version_id, asset__project_id=project_id)
    if v.asset.kind == "video" and part == "source.video":
        return play(request, v)
    if v.asset.kind == "image" and part == "source.image":
        mime = {"RGBE": "image/vnd.radiance", "PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}
        return FileResponse(v.original.open("rb"), content_type=mime[v.stats["schema"]], as_attachment=True)
    if v.asset.kind == "gltf":
        if part == "structure.json":
            return FileResponse(v.metadata.open("rb"), content_type="application/json")
        if part == "asset.glb":
            return FileResponse(v.mesh.open("rb"), content_type="model/gltf-binary", as_attachment=True, filename="asset.glb")
        if part == "source.glb" and v.original.name == v.mesh.name:
            return FileResponse(v.original.open("rb"), content_type="model/gltf-binary")
        raise Http404
    if v.asset.kind != "ifc":
        raise Http404
    if part == "asset.glb":
        info = {**version_info(v), "version": str(v.id), "asset": str(v.asset_id)}
        response = StreamingHttpResponse(stream_asset(v.mesh, info, v.metadata), content_type="model/gltf-binary")
        response["Content-Disposition"] = 'attachment; filename="asset.glb"'
        return response
    if part == "objects.json":
        return object_index(request, v.metadata)
    packed = v.original.name.endswith("/source.zip")
    source = "source.ifczip" if packed else "source.ifc"
    fields = {"geometry.glb": (v.mesh, "model/gltf-binary"),
              source: (v.original, "application/zip" if packed else "application/octet-stream")}
    if part not in fields:
        raise Http404
    field, mime = fields[part]
    return FileResponse(field.open("rb"), content_type=mime, as_attachment=part == source,
                        filename=source if packed and part == source else "")


@project_scope("GET")
def tile_file(request, project_id, version_id, part):
    v = get_object_or_404(Version.objects.only("mesh"), pk=version_id, asset__project_id=project_id,
                          asset__kind="tiles")
    mime = {".json": "application/json", ".b3dm": "application/octet-stream",
            ".i3dm": "application/octet-stream", ".glb": "model/gltf-binary"}
    if part == "bundle":
        keys = request.GET.getlist("part")
        if not 1 <= len(keys) <= 25 or any(Path(key).suffix.lower() not in mime for key in keys):
            return error("请指定 1 至 25 个同版本瓦片。", 400)
        boundary = uuid4().hex

        def body():
            for n, data in enumerate(read_tiles(Path(v.mesh.path), keys)):
                # Never put a user-supplied path in the MIME headers.
                prefix = f'--{boundary}\r\nContent-Disposition: form-data; name="{n}"'
                if data is None:
                    yield (prefix + "\r\n\r\n404\r\n").encode("ascii")
                    continue
                yield (prefix + f'; filename="{n}"\r\nContent-Type: application/octet-stream\r\n\r\n').encode("ascii")
                yield data
                yield b"\r\n"
            yield f"--{boundary}--\r\n".encode("ascii")

        return StreamingHttpResponse(body(), content_type="multipart/form-data; boundary=" + boundary)
    suffix = Path(part).suffix.lower()
    if suffix not in mime:
        raise Http404
    data = read_tile(Path(v.mesh.path), part)
    if data is None:
        raise Http404
    return HttpResponse(data, content_type=mime[suffix])


@project_scope("GET")
def tiles(request, project_id, part=None):
    # Local operator grants a single project access to a read-only test tileset.
    # No API accepts a disk location, and no directory listings are exposed.
    grant = settings.LAB / "tiles" / f"{project_id}.json"
    try:
        config = json.loads(grant.read_bytes())
        if part is None:
            return JsonResponse({"entry": config["entry"]})
        if any(p in ("", ".", "..") or ":" in p or "\\" in p for p in part.split("/")):
            raise Http404
        root = Path(config["root"]).resolve(strict=True)
        target = (root / part).resolve(strict=True)
        mime = {".json": "application/json", ".b3dm": "application/octet-stream"}
        if not target.is_relative_to(root) or target.suffix.lower() not in mime or not target.is_file():
            raise Http404
        return FileResponse(target.open("rb"), content_type=mime[target.suffix.lower()])
    except (ValueError, KeyError, OSError):
        raise Http404


def valid_primitive(instance):
    geometry = instance["geometry"]
    kind, params = geometry["type"], geometry["parameters"]
    spec = PRIMITIVES["types"].get(kind)
    if not spec or spec["version"] != instance["version"] or params.keys() != spec["parameters"].keys():
        return False
    for key, value in params.items():
        field = PRIMITIVES["fields"][key]
        if not field["unit"] and value != int(value):
            return False
        if field["min"] is None and value <= 0 or field["min"] is not None and value < field["min"]:
            return False
        if "max" in field and value > field["max"]:
            return False
    if kind == "ring" and params["inner"] >= params["radius"]:
        return False
    if ("profile" in geometry) != (kind == "lathe") or ("path" in geometry) != (kind == "tube"):
        return False
    if kind in ("lathe", "tube"):
        points = geometry["profile"] if kind == "lathe" else geometry["path"]["points"]
        if any(a == b for a, b in zip(points, points[1:])):
            return False
        if kind == "lathe":
            return any(r > 0 for r, _ in points)
        if geometry["path"]["closed"] and (len(points) < 3 or points[0] == points[-1]):
            return False
    return kind != "cylinder" or params["top"] + params["bottom"] > 0


def valid_parents(parents):
    checked = set()
    for folder in parents:
        chain = set()
        while folder is not None and folder not in checked:
            if folder in chain or folder not in parents:
                return False
            chain.add(folder)
            folder = parents[folder]
        checked.update(chain)
    return True


def validate_scene(doc, project_id, resources=None):
    issue = next(VALIDATE.iter_errors(doc), None)
    if issue:
        return error(f"场景字段或版本不受支持：{issue.json_path}", 422)
    if "cover" in doc and not library.valid_cover(doc["cover"]):
        return error("无法读取场景封面。", 422)
    environment = doc.get("environment", {})
    if environment.get("background", {}).get("kind") == "image" and "image" not in environment:
        return error("未指定背景图像。", 422)
    probe = environment.get("image", {})
    faces = set(probe.get("faces", {}).values())
    images = {probe["version"]} if "version" in probe else faces.copy()
    fog = environment.get("fog")
    if fog and "far" in fog and fog["far"] <= fog["near"]:
        return error("雾的终点应远于起点。", 422)
    views = doc.get("viewpoints", [])
    view_ids = {view["id"] for view in views}
    if len(view_ids) != len(views) or "home" in doc and doc["home"] not in view_ids:
        return error("视点标识重复或主视图引用不存在。", 422)
    ids = {i["id"] for i in doc["instances"]}
    placed = {i["id"]: i["version"] for i in doc["instances"] if "kind" not in i}
    if len(ids) != len(doc["instances"]) or any(r["instance"] not in placed for r in doc["rules"]):
        return error("实例标识重复或规则引用不存在。", 422)
    motions = doc.get("motions", [])
    cameras = [doc.get("camera", {}), *(v["camera"] for v in views)]
    for placements in (doc["instances"], doc.get("spatial", {}).get("layers", [])):
        cameras.extend(i["focusView"] for i in placements if "focusView" in i)
    cameras.extend(k["view"] for m in motions if m["kind"] == "camera" for k in m["keys"])
    if any(c["clip"]["far"] != "auto" and c["clip"]["far"] <= c["clip"]["near"] for c in cameras if "clip" in c):
        return error("远裁剪面应远于近裁剪面。", 422)
    actors = [m["actor"]["model"] for m in motions if m["kind"] == "path" and "model" in m.get("actor", {})]
    for kind in ("ifc", "gltf"):
        versions = {i["version"] for i in doc["instances"] if i.get("kind", "ifc") == kind}
        if kind == "gltf":
            versions.update(model["version"] for model in actors)
        if len(versions) != Version.objects.filter(asset__project_id=project_id, asset__kind=kind, id__in=versions).count():
            return error("资源不在当前项目中。", 404)
        if resources is not None:
            resources.update(versions)
    layers = doc.get("spatial", {}).get("layers", [])
    if len({i["id"] for i in layers} | ids) != len(layers) + len(ids):
        return error("图层与实例标识不能重复。", 422)
    sources = {i["version"] for i in layers}
    if len(sources) != Version.objects.filter(asset__project_id=project_id, asset__kind="tiles", id__in=sources).count():
        return error("图层资源不在当前项目中。", 404)
    if resources is not None:
        resources.update(sources)
    if any(abs(math.hypot(*i["rotation"]) - 1) > 1e-5 for i in layers):
        return error("图层旋转四元数须为单位长度。", 422)
    maps = doc.get("spatial", {}).get("maps", [])
    if maps:
        services = {str(key): protocol for key, protocol in
                    MapService.objects.filter(project_id=project_id).values_list("id", "protocol")}
        if any(services.get(m["service"]) != m["protocol"] for m in maps):
            return error("项目中未找到匹配的地图服务。", 404)
    references = {}
    finishes = {}
    structures = {}
    node_edits = {i["version"] for i in doc.get("instances", []) if i.get("nodeGeometry") or i.get("nodeLights")}

    def structure(key):
        if key not in structures:
            v = get_object_or_404(Version.objects.only("metadata", "mesh"), id=key, asset__project_id=project_id)
            with v.metadata.open("rb") as data:
                meta = json.load(data)
                structures[key] = {k: {o["id"] for o in values} for k, values in meta.items()
                                   if k in ("nodes", "materials", "variants", "animations")}
            if key in node_edits:
                with v.mesh.open("rb") as geometry:
                    structures[key].update(editable_nodes(geometry, meta["nodes"]))
        return structures[key]

    for actor in actors:
        if "animation" in actor and actor["animation"] not in structure(actor["version"])["animations"]:
            return error("人物动画不属于当前资源版本。", 422)
    if doc["format"] == "nbim2.scene/1":
        for instance in doc["instances"]:
            graphic = instance.get("kind") == "gltf"
            parts = instance.get("nodes" if graphic else "components", {})
            for pose in (instance, *parts.values()):
                if abs(math.hypot(*pose["rotation"]) - 1) > 1e-5:
                    return error("旋转四元数须为单位长度。", 422)
            primitive = instance.get("kind") == "primitive"
            if primitive and not valid_primitive(instance):
                return error("几何体版本或参数不匹配。", 422)
            local = instance.get("nodeMaterials" if graphic or primitive else "componentMaterials", {})
            edits = [instance.get("materials", {}), *local.values()]
            images.update(v for group in edits for edit in group.values()
                          for v in edit.get("textures", {}).values() if v is not None)
            if graphic:
                index = structure(instance["version"])
                if instance.get("nodeGeometry") and not index["meshes"].issuperset(instance["nodeGeometry"]):
                    return error("网格修改仅适用于本版本场景中的普通三角网格。", 422)
                for node, edit in instance.get("nodeLights", {}).items():
                    kind = index["lights"].get(node)
                    if (not kind or kind == "directional" and "distance" in edit or
                            kind != "spot" and ("cone" in edit or "penumbra" in edit)):
                        return error("节点没有对应的灯光或参数不适用于此灯光类型。", 422)
                if (not index["nodes"].issuperset(parts) or
                        not index["nodes"].issuperset(instance.get("hiddenNodes", [])) or
                        not index["nodes"].issuperset(local) or
                        any(not index["materials"].issuperset(group) for group in edits) or
                        any(k in instance and instance[k] not in index[k+"s"] for k in ("variant", "animation"))):
                    return error("节点、材质或动画不属于当前资源版本。", 422)
            elif not primitive:
                if parts:
                    references.setdefault(instance["version"], set()).update(parts)
                if instance.get("materials") or instance.get("componentMaterials"):
                    finishes.setdefault(instance["version"], []).append(instance)
    images.update(s["texture"] for s in doc.get("shapes", []) if "texture" in s)
    panoramas = doc.get("panoramas", [])
    images.update(p["image"] for p in panoramas)
    labels = doc.get("labels", [])
    videos = {tag["video"] for tag in labels if "video" in tag}
    widgets = doc.get("widgets", [])
    videos.update(w["video"] for w in widgets if w["kind"] == "video")
    videos.update(s["video"] for s in doc.get("shapes", []) if s["kind"] == "groundVideo")
    projectors = doc.get("projectors", [])
    for projector in projectors:
        media = projector["media"]
        bucket = images if media["kind"] == "image" else videos
        bucket.add(media["version"])
    if len(videos) != Version.objects.filter(asset__project_id=project_id, asset__kind="video", id__in=videos).count():
        return error("视频不在当前项目中。", 404)
    card_images = {w["image"] for w in widgets if w["kind"] == "image"}
    sheets = doc.get("sheets", [])
    card_images.update(s["image"] for s in sheets)
    for label in labels:
        sprite = label.get("billboard", {}).get("sprite")
        if sprite:
            if "card" in label:
                return error("图片精灵不能同时使用标签模板。", 422)
            card_images.add(sprite["image"])
        if "card" in label:
            try:
                check_card(label["card"])
            except (ValueError, AssertionError) as exc:
                return error(str(exc) if isinstance(exc, ValueError) else "标签模板结构无效。", 422)
            if "image" in label["card"]:
                card_images.add(label["card"]["image"])
    if card_images:
        images.update(card_images)
        if Version.objects.filter(asset__project_id=project_id, asset__kind="image", id__in=card_images, stats__schema="RGBE").exists():
            return error("标签、图纸和画布图像须使用 PNG、JPEG 或 WebP。", 422)
    sources = Version.objects.filter(asset__project_id=project_id, asset__kind="image", id__in=images)
    if len(images) != sources.count():
        return error("图像不在当前项目中。", 404)
    if faces:
        stats = list(sources.filter(id__in=faces).values_list("stats", flat=True))
        edge = stats[0]["width"]
        if any(s["width"] != edge or s["height"] != edge for s in stats):
            return error("天空盒的六个面须为相同尺寸的正方形。", 422)
        if len({s["schema"] == "RGBE" for s in stats}) > 1:
            return error("HDR 天空盒的六个面须全部使用 HDR 图像。", 422)
    if resources is not None:
        resources.update(videos | images)
    motion_ids = {m["id"] for m in motions}
    if len(motion_ids) != len(motions):
        return error("动画标识重复。", 422)
    sources = {i["id"]: i["version"] for i in [*doc["instances"], *layers]}
    lights = doc.get("lights", [])
    light_types = {light["id"]: light["kind"] for light in lights}
    targets = []
    placed_models = {i["id"]: i for i in doc["instances"]}
    for motion in motions:
        if motion["kind"] == "path":
            points = motion["points"]
            if any(a == b for a, b in zip(points, points[1:])):
                return error("路径中的相邻点不能重合。", 422)
            continue
        keys = motion["keys"]
        if any(a["at"] >= b["at"] for a, b in zip(keys, keys[1:])):
            return error("同一动画中的关键帧时刻需要递增。", 422)
        if motion["kind"] == "camera":
            if any(k["view"]["eye"] == k["view"]["target"] for k in keys):
                return error("相机关键帧的观察点和目标点不能重合。", 422)
            continue
        if motion["kind"] == "light":
            kind = light_types.get(motion["light"])
            if any(k["state"]["kind"] != kind for k in keys):
                return error("未找到动画对应的灯光或其类型不符。", 422)
            if any(abs(math.hypot(*k["state"]["rotation"]) - 1) > 1e-5 for k in keys):
                return error("灯光关键帧旋转四元数须为单位长度。", 422)
            continue
        targets.append(motion["target"])
        if motion["kind"] == "material":
            target, slot = motion["target"], motion["slot"]
            model = placed_models.get(target["instance"])
            if not model or model["version"] != target["version"]:
                return error("材质动画与模型版本不符。", 422)
            version = model["version"]
            if model.get("kind") == "primitive":
                if slot != "surface":
                    return error("未找到该几何体的材质。", 422)
            elif model.get("kind") == "gltf":
                if slot not in structure(version)["materials"]:
                    return error("材质动画不属于当前资源版本。", 422)
            else:
                if motion["channel"] in VALIDATE.schema["$defs"]["physicalChannels"]["properties"]:
                    return error("该物理表面动画不适用于 IFC 材质。", 422)
                scope = {"componentMaterials": {target["globalId"]: [slot]}} if "globalId" in target else {"materials": [slot]}
                finishes.setdefault(version, []).append(scope)
            continue
        if "globalId" in motion["target"] and any("visible" in k for k in keys):
            return error("显隐关键帧仅适用于整个放置、资源节点或灯光。", 422)
        if any(abs(math.hypot(*k["pose"]["rotation"]) - 1) > 1e-5 for k in keys):
            return error("关键帧旋转四元数须为单位长度。", 422)
    triggers = doc.get("triggers", [])
    if len({t["id"] for t in triggers}) != len(triggers):
        return error("触发器标识重复。", 422)
    for trigger in triggers:
        region = trigger["region"]
        if region["kind"] == "area":
            if abs(math.hypot(*region["normal"]) - 1) > 1e-5:
                return error("投影方向须为单位向量。", 422)
            targets.append(region["watch"])
        for action in trigger["actions"]:
            if "target" in action:
                targets.append(action["target"])
            if "motion" in action and action["motion"] not in motion_ids:
                return error("找不到触发器引用的动画。", 422)
    targets.extend(a["target"] for a in labels if "target" in a)
    if len({s["id"] for s in sheets}) != len(sheets):
        return error("图纸标识不能重复。", 422)
    for sheet in sheets:
        for mark in sheet["marks"]:
            left, top, right, bottom = mark["rect"]
            if left >= right or top >= bottom:
                return error("图纸标记须有宽度与高度。", 422)
            if mark["target"]["instance"] not in placed_models:
                return error("图纸标记不属于场景中的模型实例。", 422)
            targets.append(mark["target"])
    for projector in projectors:
        if any(t["instance"] not in placed_models for t in projector["targets"]):
            return error("投影目标不属于场景中的模型实例。", 422)
        targets.extend(projector["targets"])
    for target in targets:
        key, version = target["instance"], target["version"]
        if sources.get(key) != version:
            return error("目标与放置实例版本不符。", 422)
        if "globalId" in target:
            if key not in placed:
                return error("目标构件不属于此实例。", 422)
            references.setdefault(version, set()).add(target["globalId"])
        if "node" in target and (doc["format"] != "nbim2.scene/1" or
                                 target["node"] not in structures.get(version, {}).get("nodes", set())):
            return error("目标节点不属于此实例。", 422)
    sets = doc.get("sets", [])
    shapes = doc.get("shapes", [])
    shape_ids = {s["id"] for s in shapes}
    map_ids = {m["id"] for m in maps}
    if len(map_ids) != len(maps) or map_ids.intersection(sources) or map_ids.intersection(shape_ids):
        return error("底图与其他对象标识不能重复。", 422)
    if len(shape_ids) != len(shapes) or shape_ids.intersection(sources):
        return error("图形标识重复或与放置实例冲突。", 422)
    light_ids = set(light_types)
    if len(light_ids) != len(lights) or light_ids.intersection(shape_ids | map_ids | sources.keys()):
        return error("灯光与其他对象标识不能重复。", 422)
    if any(abs(math.hypot(*light["rotation"]) - 1) > 1e-5 for light in lights):
        return error("灯光旋转需使用单位四元数。", 422)
    pin_ids = {p["id"] for p in panoramas}
    if len(pin_ids) != len(panoramas) or pin_ids.intersection(light_ids | shape_ids | map_ids | sources.keys()):
        return error("全景点与其他对象标识不能重复。", 422)
    label_ids = {a["id"] for a in labels}
    if len(label_ids) != len(labels) or label_ids.intersection(pin_ids | light_ids | shape_ids | map_ids | sources.keys()):
        return error("标签与其他对象标识不能重复。", 422)
    terrain_ids = {m["id"] for m in maps if m["protocol"] == "TERRAIN"}
    projector_ids = {p["id"] for p in projectors}
    if len(projector_ids) != len(projectors) or projector_ids & (label_ids | pin_ids | light_ids | shape_ids | map_ids | sources.keys()):
        return error("投影仪与其他对象标识不能重复。", 422)
    if any(abs(math.hypot(*p["rotation"]) - 1) > 1e-5 for p in projectors):
        return error("投影仪旋转需使用单位四元数。", 422)
    if any("terrain" in m and m["terrain"] not in terrain_ids for m in maps):
        return error("底图引用的地形不存在。", 422)
    surface_ids = terrain_ids | {layer["id"] for layer in layers}
    ground_ids = {m["id"] for m in maps if "vector" not in m}
    for shape in shapes:
        valid_layers = {"terrainOpacity": terrain_ids, "groundVideo": ground_ids}.get(shape["kind"], surface_ids)
        if "layer" in shape and shape["layer"] not in valid_layers:
            return error("面域引用的底图、地形或倾斜图层不匹配。", 422)
        if "frame" in shape and abs(math.hypot(*shape["frame"]["rotation"]) - 1) > 1e-5:
            return error("图形坐标系需使用单位四元数。", 422)
        if shape["kind"] == "batch":
            members = shape["members"]
            if len({m["id"] for m in members}) != len(members):
                return error("同一批次内的拉伸体标识不能重复。", 422)
            if any(m["bottom"] == m["top"] for m in members):
                return error("拉伸体两端不能重合。", 422)
            continue
        points = shape["points"]
        if shape["kind"] == "heatmap":
            if len(shape["weights"]) != len(points) or any(p[1] != points[0][1] for p in points):
                return error("每个热力点应有对应权重并位于同一基准面。", 422)
            lo, hi = shape["range"]
            stops = [s["at"] for s in shape["gradient"]]
            if lo >= hi or any(a >= b for a, b in zip(stops, stops[1:])):
                return error("热力图显示范围或色标顺序无效。", 422)
        if shape["kind"] in ("water", "extrusion") and any(p[1] != points[0][1] for p in points):
            return error("水面与拉伸底面的点需要在同一高度。", 422)
        if shape["kind"] in ("fence", "line", "trail") and any(a == b for a, b in zip(points, points[1:])):
            return error("图形中的相邻点不能重合。", 422)
    if len({s["id"] for s in sets}) != len(sets):
        return error("选择集标识重复。", 422)
    widget_ids = {w["id"] for w in widgets}
    if len(widget_ids) != len(widgets) or widget_ids & (
            label_ids | pin_ids | light_ids | shape_ids | map_ids | projector_ids | sources.keys()):
        return error("画布组件标识重复或与场景对象冲突。", 422)
    if any(w["min"] >= w["max"] for w in widgets if "min" in w):
        return error("组件量程上限需大于下限。", 422)
    folders = doc.get("subscenes", [])
    parents = {s["id"]: s.get("parent") for s in folders}
    assemblies = doc.get("assemblies", [])
    objects = (doc["instances"], layers, shapes, lights, panoramas, labels, projectors)
    if len(parents) != len(folders) or any(
            "subscene" in i and i["subscene"] not in parents
            for collection in (*objects, sets, views, motions, triggers, maps, assemblies, widgets, sheets)
            for i in collection):
        return error("子场景标识重复或引用不存在。", 422)
    if not valid_parents(parents):
        return error("子场景父级不存在或形成循环。", 422)
    groups = {g["id"]: g.get("assembly") for g in assemblies}
    if (len(groups) != len(assemblies) or not valid_parents(groups)
            or groups.keys() & parents.keys() or any(
                obj["id"] in groups or "assembly" in obj and obj["assembly"] not in groups
                for collection in objects for obj in collection)):
        return error("编组标识冲突、引用不存在或形成循环。", 422)
    members = {}
    for selection in sets:
        for group in selection["groups"]:
            if placed.get(group["instance"]) != group["version"]:
                return error("选择集中的构件与放置实例版本不符。", 422)
            members.setdefault(group["version"], set()).update(group["ids"])
    for version in references.keys() | members.keys() | finishes.keys():
        v = get_object_or_404(Version.objects.only("metadata"), id=version, asset__project_id=project_id)
        with v.metadata.open("rb") as index:
            objects = json.load(index)["objects"]
        if references.get(version, set()).difference(o["globalId"] for o in objects if o["geometry"]):
            return error("当前模型版本中未找到对应的构件几何。", 422)
        if members.get(version, set()).difference(o["globalId"] for o in objects):
            return error("当前模型版本中未找到选择集构件。", 422)
        if version in finishes:
            slots = {o["globalId"]: o["renderMaterials"] for o in objects if o.get("renderMaterials")}
            shared = {key for group in slots.values() for key in group}
            for item in finishes[version]:
                if not shared.issuperset(item.get("materials", {})):
                    return error("材质不属于当前 IFC 版本。", 422)
                for guid, edits in item.get("componentMaterials", {}).items():
                    if guid not in slots or not set(slots[guid]).issuperset(edits):
                        return error("该构件没有使用指定材质。", 422)
    return None


def read_json(request):
    data = json.loads(request.body)
    json.dumps(data, allow_nan=False)
    return data


@project_scope("POST")
def export_delivery(request, project_id):
    try:
        doc = read_json(request)
    except (ValueError, RecursionError):
        return error("场景 JSON 格式不正确。", 400)
    resources = set()
    issue = validate_scene(doc, project_id, resources)
    if issue is not None:
        return issue
    return delivery.download(project_id, resources, doc)


def saved_again(scene, doc):
    # Compare JSON, not Python values (True == 1). Never acknowledge newer edits.
    if json.dumps(scene.document, sort_keys=True) != json.dumps(doc, sort_keys=True):
        return error(f"上次保存已写入 R{scene.revision}，当前内容与其不同，未覆盖该版本。", 409)
    return JsonResponse(scene_info(scene))


def save(request, project_id, scene_id=None, *, validate_only=False):
    try:
        doc = read_json(request)
    except (ValueError, RecursionError):
        return error("场景 JSON 格式不正确。", 400)
    issue = validate_scene(doc, project_id)
    if issue is not None:
        return issue
    if validate_only:
        return HttpResponse(status=204)
    key = None
    if "X-Scene-Write" in request.headers:
        try:
            token = UUID(request.headers["X-Scene-Write"])
        except ValueError:
            return error("保存请求标识格式不正确。", 400)
        key = uuid5(project_id, f"{request.user.pk}:{token}")
    if scene_id is None:
        if key is None:
            return JsonResponse(scene_info(Scene.objects.create(project_id=project_id, document=doc)), status=201)
        s, created = Scene.objects.get_or_create(project_id=project_id, creation_request=key, defaults={"document": doc})
        if created:
            return JsonResponse(scene_info(s), status=201)
        if s.revision == 1 and not s.removed:
            return saved_again(s, doc)
        return error("上次新建的场景已发生变化，未重复创建。", 409)
    rows = Scene.objects.filter(pk=scene_id, project_id=project_id)
    s = get_object_or_404(rows.defer("document"))
    if s.removed:
        return error("场景已移入回收站，未覆盖原场景。", 409)
    base = request.headers.get("If-Match")
    if base == str(s.revision):
        count = rows.filter(revision=s.revision, removed=None).update(
            document=doc, revision=s.revision + 1, updated=timezone.now(), update_request=key)
        if count == 1:
            return JsonResponse({"id": s.id, "revision": s.revision + 1, "document": doc})
    if key is not None:
        previous = rows.filter(update_request=key, removed=None).first()
        if previous and base == str(previous.revision - 1):
            return saved_again(previous, doc)
    return error("场景版本已变化，未覆盖新版本。", 409)


def template_media(project_id, designs):
    media = {}
    for kind in ("image", "video"):
        ids = {entry[kind] for entry in designs if kind in entry}
        files = Version.objects.filter(asset__project_id=project_id, asset__kind=kind, id__in=ids)
        rows = [version_info(v) for v in files.select_related("asset").order_by("created")]
        if len(rows) != len(ids):
            raise Http404
        media[kind + "s"] = rows
    return media


@project_scope("GET")
def display_list(request, project_id, kind):
    if kind not in DISPLAY:
        raise Http404
    items = list(DisplayTemplate.objects.filter(project_id=project_id, kind=kind)
                 .order_by("-id").values("key", "name", "design"))
    return JsonResponse({"items": items, **template_media(project_id, [p["design"] for p in items])})


@project_scope("PUT")
def keep_display(request, project_id, kind, key):
    if kind not in DISPLAY:
        raise Http404
    try:
        data = read_json(request)
    except (ValueError, RecursionError):
        return error("模板 JSON 格式不正确。", 400)
    if (not isinstance(data, dict) or set(data) != {"name", "design"} or not isinstance(data["name"], str)
            or not DISPLAY[kind].is_valid(data["design"])):
        return error("模板参数不正确。", 422)
    design = data["design"]
    if kind == "label":
        try:
            check_card(design)
        except (ValueError, AssertionError) as exc:
            return error(str(exc) if isinstance(exc, ValueError) else "标签模板结构无效。", 422)
    elif "min" in design and design["min"] >= design["max"]:
        return error("量程上限需大于下限。", 422)
    media = template_media(project_id, [design])
    if any(image["stats"]["schema"] == "RGBE" for image in media["images"]):
        return error("标签和画布图像须使用 PNG、JPEG 或 WebP。", 422)
    item, created = DisplayTemplate.objects.get_or_create(project_id=project_id, key=key, defaults={**data, "kind": kind})
    if not created and (item.kind != kind or item.name != data["name"] or item.design != design):
        return error("此标识已有其他模板，未覆盖原记录。", 409)
    return JsonResponse({"key": key, "name": item.name, "design": item.design}, status=201 if created else 200)


def material_images(edits, project_id):
    versions = {v for edit in edits for v in edit.get("textures", {}).values() if v is not None}
    images = Version.objects.filter(asset__project_id=project_id, asset__kind="image", id__in=versions)
    rows = [version_info(v) for v in images.select_related("asset").order_by("created")]
    if len(rows) != len(versions):
        raise Http404
    return rows


@project_scope("GET")
def material_presets(request, project_id):
    items = list(MaterialPreset.objects.filter(project_id=project_id).order_by("-id").values("key", "name", "edit"))
    return JsonResponse({"items": items, "images": material_images((p["edit"] for p in items), project_id)})


@project_scope("PUT")
def keep_material(request, project_id, key):
    try:
        data = read_json(request)
    except (ValueError, RecursionError):
        return error("材质 JSON 格式不正确。", 400)
    if (not isinstance(data, dict) or set(data) != {"name", "edit"} or not isinstance(data["name"], str)
            or not MATERIAL.is_valid(data["edit"])):
        return error("材质参数不正确。", 422)
    material_images([data["edit"]], project_id)
    preset, created = MaterialPreset.objects.get_or_create(project_id=project_id, key=key, defaults=data)
    if not created and (preset.name != data["name"] or preset.edit != data["edit"]):
        return error("材质已入库，未覆盖原记录。", 409)
    return JsonResponse({"key": key, "name": preset.name, "edit": preset.edit}, status=201 if created else 200)


@project_scope("GET")
def recovery_list(request, project_id):
    points = RecoveryPoint.objects.filter(project_id=project_id, owner=request.user)
    if "before" in request.GET:
        before = request.GET["before"]
        if not before.isdecimal() or len(before) > 19 or int(before) >= 2**63:
            return error("恢复点分页位置无效。", 400)
        points = points.filter(id__lt=int(before))
    rows = list(points.order_by("-id").annotate(name=KT("document__name"))
                .values("id", "key", "label", "created", "name")[:21])
    return JsonResponse({"items": [{k: v for k, v in row.items() if k != "id"} for row in rows[:20]],
                         "before": str(rows[19]["id"]) if len(rows) > 20 else None})


@project_scope("GET", "PUT", "DELETE")
def recovery(request, project_id, key):
    scope = {"project_id": project_id, "owner": request.user, "key": key}
    if request.method == "PUT":
        try:
            entry = read_json(request)
        except (ValueError, RecursionError):
            return error("恢复点 JSON 格式不正确。", 400)
        if not isinstance(entry, dict) or set(entry) != {"label", "document"} or not isinstance(entry["label"], str):
            return error("恢复点格式不正确。", 422)
        issue = validate_scene(entry["document"], project_id)
        if issue is not None:
            return issue
        # A previous attempt with an interrupted response may have succeeded.
        point, created = RecoveryPoint.objects.get_or_create(**scope, defaults=entry)
        if not created and (point.label != entry["label"] or point.document != entry["document"]):
            return error("恢复点已存在，未覆盖原记录。", 409)
        return JsonResponse({"key": key, "created": point.created}, status=201 if created else 200)
    point = get_object_or_404(RecoveryPoint, **scope)
    if request.method == "DELETE":
        point.delete()
        return HttpResponse(status=204)
    return JsonResponse({"key": point.key, "label": point.label, "document": point.document})


@project_scope("GET", "PUT", "DELETE")
def scene(request, project_id, scene_id):
    if request.method == "PUT":
        return save(request, project_id, scene_id)
    if request.method == "DELETE":
        return library.move(request, project_id, scene_id, remove=True)
    return JsonResponse(scene_info(get_object_or_404(Scene, id=scene_id, project_id=project_id, removed=None)))


def index(request, page="index.html"):
    if settings.MANAGED and page == "index.html" and not request.GET.get("project"):
        return redirect("/projects/?backend=webgl2" if request.GET.get("backend") == "webgl2" else "/projects/")
    return FileResponse((DIST / page).open("rb"), content_type="text/html; charset=utf-8")


def handler404(request, exception):
    if settings.MANAGED and request.path.startswith(("/manage/", "/projects/")):
        return render(request, "team/missing.html", {"title": "无法访问"}, status=404)
    return error("未找到资源。", 404)


def handler500(request):
    return error("服务处理失败。", 500)


def page(view):
    if settings.MANAGED:
        return login_required(view)

    def trial(request, **kwargs):
        # Bookmarks from before publication keep their scene/model IDs.
        if request.GET.get("project"):
            shared = public_member()
            if shared is not None:
                try:
                    previous = UUID(request.GET["project"])
                except ValueError:
                    raise Http404
                if previous != shared.project_id and Project.objects.filter(pk=previous).exists():
                    query = request.GET.copy()
                    query["project"] = str(shared.project_id)
                    return redirect(request.path + "?" + query.urlencode())
        return view(request, **kwargs)
    return trial


base = "api/projects/<uuid:project_id>/"
urlpatterns = [
    path("", page(index)),
    path("host", page(index), {"page": "host.html"}),
    path("view/", page(library.player)),
    path("view/sdk/<path:path>", serve, {"document_root": DIST / "esm"}),
    path("view/player.css", serve, {"document_root": library.PLAYER, "path": "player.css"}),
    path("view/note.css", serve, {"document_root": library.PLAYER, "path": "note.css"}),
    path("assets/<path:path>", serve, {"document_root": DIST / "assets"}),
    path("api/session", session),
    path(base, workspace),
    path(base + "phases", model_library.add_phase),
    path(base + "phases/<uuid:phase_id>", model_library.edit_phase),
    path(base + "models/<uuid:asset_id>", model_library.update_model),
    path(base + "models/<uuid:asset_id>/restore", model_library.restore_model),
    path(base + "versions", upload),
    path(base + "imports", imports),
    path(base + "imports/<uuid:job_id>", progress),
    path(base + "imports/<uuid:job_id>/cancel", cancel),
    path(base + "versions/<uuid:version_id>/<str:part>", file_part),
    path(base + "tilesets/<uuid:version_id>/<path:part>", tile_file),
    path(base + "maps/lookup", find_map),
    path(base + "maps/<uuid:service_id>/", read_map),
    path(base + "maps/<uuid:service_id>/<path:part>", read_map),
    path(base + "tiles", tiles),
    path(base + "tiles/<path:part>", tiles),
    path(base + "recovery", recovery_list),
    path(base + "materials", material_presets),
    path(base + "materials/<uuid:key>", keep_material),
    path(base + "templates/<str:kind>", display_list),
    path(base + "templates/<str:kind>/<uuid:key>", keep_display),
    path(base + "recovery/<uuid:key>", recovery),
    path(base + "scenes", project_scope("POST")(save)),
    path(base + "scenes/validate", project_scope("POST")(save), {"validate_only": True}),
    path(base + "scenes/delivery", export_delivery),
    path(base + "scenes/<uuid:scene_id>", scene),
    path(base + "scenes/<uuid:scene_id>/cover", library.cover),
    path(base + "scenes/<uuid:scene_id>/restore", project_scope("POST")(library.move)),
]
if settings.MANAGED:
    if settings.PUBLIC_HOST:
        urlpatterns = [path("team/", include(urlpatterns))]
    urlpatterns.append(path("", include("review.team.urls")))
else:
    urlpatterns.append(path("api/workspaces", create_space))
    urlpatterns.append(path(base + "samples/<str:sample>", open_sample))
