"""Private model publications. Worker arguments contain only an opaque local conversion id."""
import hashlib
import json
from pathlib import Path
from shutil import copyfile, which
import subprocess
import sys
from time import monotonic
from uuid import uuid4

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django_tasks import task, TaskResultStatus
from django_tasks.exceptions import TaskResultDoesNotExist
import psutil

from .maps import tile_entry
from .models import Asset, Conversion, MapService, MediaSource, Membership, ModelPhase, Version

PROCESSORS = settings.BASE_DIR / "processor"
WORKER_TIMEOUT = 3600


class BadInput(Exception):
    pass


class MissingPhase(BadInput):
    pass


class MissingResource(BadInput):
    pass


class TileServiceUnavailable(BadInput):
    pass


class ModelSourceUnavailable(BadInput):
    pass


class MissingBlender(BadInput):
    pass


class UnsupportedFBX(BadInput):
    pass


class MissingMesh(BadInput):
    pass


class MissingNode(BadInput):
    pass


PACKAGE_ERRORS = {3: MissingResource, 4: MissingBlender, 5: UnsupportedFBX, 6: MissingMesh, 7: MissingNode}


class MissingProbe(Exception):
    pass


class Expired(Exception):
    pass


class PermissionLost(Exception):
    pass


class Stopped(Exception):
    pass


def directory(project, version):
    # Both identifiers come from UUID fields. Never join a user-supplied file name.
    return Path(settings.MEDIA_ROOT) / str(project) / str(version)


def prepare(project, version):
    folder = directory(project, version)
    folder.mkdir(parents=True, exist_ok=False)
    return folder


def source_kind(name):
    suffix = Path(name).suffix.lower()
    if suffix in (".hdr", ".png", ".jpg", ".jpeg", ".webp"):
        return "image"
    if suffix in (".mp4", ".webm", ".ogv", ".ogg"):
        return "video"
    return {".ifc": "ifc", ".ifczip": "archive", ".zip": "archive", ".glb": "gltf", ".gltf": "gltf", ".fbx": "gltf"}.get(suffix)


def source_file(name):
    suffix = Path(name).suffix.lower()
    if suffix == ".ifczip":
        return "source.zip"
    if suffix in (".zip", ".gltf", ".fbx"):
        return "source" + suffix
    return files(source_kind(name))[0]


def files(kind, original=None):
    if kind == "video":
        return "source.video", "source.video", "video.json"
    if kind == "image":
        return "source.image", "source.image", "image.json"
    if kind == "gltf":
        if original and original != "source.glb":
            return original, "geometry.glb", "structure.json"
        return "source.glb", "source.glb", "structure.json"
    if kind == "tiles":
        return original or "source.zip", "content.3dtiles", "tiles.json"
    if kind == "ifc":
        return original or "source.ifc", "geometry.glb", "objects.json"
    raise BadInput


def verify(folder, kind="ifc", original=None):
    source, mesh, metadata = files(kind, original)
    with (folder / source).open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    with (folder / metadata).open("rb") as f:
        index = json.load(f)
        if index["sourceSHA256"] != digest:
            raise ValueError("Source and index checksums differ")
    if kind == "gltf" and source != mesh:
        with (folder / mesh).open("rb") as f:
            if index["geometrySHA256"] != hashlib.file_digest(f, "sha256").hexdigest():
                raise ValueError("Geometry and index checksums differ")
    stats = json.loads((folder / "stats.json").read_bytes())
    sizes = [(source, "sourceBytes"), (metadata, "indexBytes")]
    if kind not in ("image", "video"):
        sizes.append((mesh, "geometryBytes"))
    for filename, field in sizes:
        if (folder / filename).stat().st_size != stats[field]:
            raise ValueError("Incomplete conversion output")
    return stats


def publish(project, version, name, stats, asset=None, kind="ifc", original=None, requested_phase=None, asset_name=None):
    key = f"{project}/{version}/"
    source, mesh, metadata = files(kind, original)
    if asset is None:
        phase = None
        if kind in ("ifc", "gltf"):
            phases = ModelPhase.objects.filter(project_id=project)
            try:
                phase = phases.get(pk=requested_phase) if requested_phase else phases.get(is_default=True)
            except ModelPhase.DoesNotExist:
                raise MissingPhase from None
        elif requested_phase:
            raise BadInput
        asset = Asset.objects.create(project_id=project, name=asset_name if asset_name is not None else name,
                                     kind=kind, phase=phase)
    if asset.kind != kind:
        raise BadInput
    return Version.objects.create(id=version, asset=asset, source_name=name, stats=stats, original=key+(original or source),
                                  mesh=key+mesh, metadata=key+metadata)


def public_version(project, sample):
    version = uuid4()
    folder = prepare(project, version)
    source = settings.LAB / "samples" / (sample + ".ifc")
    copyfile(source, folder / "source.ifc")
    for part in ("geometry.glb", "objects.json", "stats.json"):
        copyfile(settings.LAB / "results" / sample / part, folder / part)
    return publish(project, version, source.name, verify(folder))


def run_processor(job, timeout, service=None):
    folder = directory(job.project_id, job.id)
    start = monotonic()
    kind = "tiles" if service else source_kind(job.name)
    source = "source.json" if service else source_file(job.name)
    packaged = kind == "archive" or source in ("source.gltf", "source.fbx")
    if source == "source.glb":
        node = which("node")
        if not node:
            raise MissingNode
        args = [node, str(PROCESSORS / "gltf.mjs")]
    else:
        script = PROCESSORS / {"archive": "package.py", "gltf": "package.py", "ifc": "ifc.py",
                               "image": "picture.py", "video": "video.py", "tiles": "tileset.py"}[kind]
        args = [sys.executable, "-I", str(script)]
    args.extend([str(folder / source), str(folder)])
    if service:
        args.extend(["--service", service.endpoint])
    if packaged:
        args.append(which("node") or "")
    if kind == "video":
        probe = which("ffprobe")
        if not probe:
            raise MissingProbe
        args.append(str(Path(probe).resolve()))
    # In a Windows venv the launcher has a Python child. Stop only this job's process tree.
    proc = psutil.Popen(args, cwd=folder, stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        while proc.poll() is None:
            try:
                proc.wait(timeout=1)
            except (psutil.TimeoutExpired, subprocess.TimeoutExpired):
                if monotonic() - start >= timeout:
                    raise Expired
                if job.task_id and Conversion.objects.filter(pk=job.id, cancelled=True).exists():
                    raise Stopped
        if packaged and proc.returncode in PACKAGE_ERRORS:
            raise PACKAGE_ERRORS[proc.returncode]
        if service and proc.returncode == 8:
            raise TileServiceUnavailable
        if proc.returncode:
            raise BadInput
    finally:
        if proc.poll() is None:
            try:
                children = proc.children(recursive=True)
            except psutil.NoSuchProcess:
                children = []
            for child in [*reversed(children), proc]:
                try:
                    child.kill()
                except psutil.NoSuchProcess:
                    pass
            psutil.wait_procs(children, timeout=5)
            proc.wait()


def authorized(job):
    if job.cancelled:
        raise Stopped
    if not Membership.current().filter(project_id=job.project_id, user_id=job.submitted_by_id,
                                       edit=True).exists():
        raise PermissionLost


def stage_model(job):
    from .remote_media import SourceError, read_media
    source = MediaSource.objects.filter(id=job.model_source_id, project_id=job.project_id).first()
    if not source or source_kind(source.endpoint) != "gltf":
        raise ModelSourceUnavailable
    try:
        with read_media(source.endpoint) as media:
            if media.name != job.name:
                raise ModelSourceUnavailable
            job.refresh_from_db(fields=["cancelled"])
            authorized(job)
            path = directory(job.project_id, job.id) / source_file(job.name)
            with path.open("xb") as f:
                for chunk in media.chunks():
                    f.write(chunk)
    except SourceError:
        raise ModelSourceUnavailable from None


@task()
def convert(job_id, timeout=WORKER_TIMEOUT):
    job = Conversion.objects.get(pk=job_id)
    if job.published_id:
        return str(job.published_id)
    try:
        authorized(job)
        service = None
        if job.tiles_service_id:
            service = MapService.objects.filter(id=job.tiles_service_id, project_id=job.project_id,
                                                protocol="3DTILES").first()
            if not service or tile_entry(service.endpoint) != job.name:
                raise TileServiceUnavailable
        if job.model_source_id:
            stage_model(job)
        run_processor(job, timeout, service)
        kind = "tiles" if service else source_kind(job.name)
        folder = directory(job.project_id, job.id)
        if kind == "archive":
            kind = json.loads((folder / "stats.json").read_bytes())["kind"]
            if kind not in ("tiles", "gltf", "ifc") or (job.name.lower().endswith(".ifczip") and kind != "ifc"):
                raise BadInput
        original = "source.json" if service else source_file(job.name)
        stats = verify(folder, kind, original)
        with transaction.atomic():
            job = Conversion.objects.select_for_update().get(pk=job_id)
            authorized(job)
            if job.task_id and expired(convert.get_result(str(job.task_id))):
                raise Expired
            asset = Asset.objects.get(pk=job.asset_id, project_id=job.project_id) if job.asset_id else None
            version = publish(job.project_id, job.id, job.name, stats, asset, kind, original,
                              job.requested_phase, service.name if service else None)
            job.published = version
            job.save(update_fields=["published"])
            return str(version.id)
    except Stopped:
        # The job, not the worker result, records the user's explicit cancellation.
        return None


def failure(kind, filename=None):
    noun = {"ifc": "IFC", "archive": "模型压缩包", "gltf": "glTF", "image": "图像", "video": "视频"}.get(filename and source_kind(filename), "模型")
    if filename and Path(filename).suffix.lower() in (".fbx", ".glb"):
        noun = Path(filename).suffix[1:].upper()
    if filename and filename.lower().endswith(".json"):
        noun = "3D Tiles"
    if kind == TileServiceUnavailable.__name__:
        return "无法完整读取 3D Tiles 服务，请检查入口、子瓦片和连接，未发布版本。", 502
    if kind == ModelSourceUnavailable.__name__:
        return "无法完整读取登记的模型文件，请检查地址与连接，未发布版本。", 502
    if kind == MissingPhase.__name__:
        return "所选模型阶段已不存在，未发布模型。", 409
    if kind == MissingBlender.__name__:
        return "处理服务尚未配置可用的 Blender 5.0，未转换 FBX。", 503
    if kind == UnsupportedFBX.__name__:
        return "无法读取该 FBX，请使用二进制 FBX 7.1–7.x。", 422
    if kind == MissingMesh.__name__:
        return "FBX 中没有可显示的网格，请检查是否只导出了动画或骨架。", 422
    if kind == MissingNode.__name__:
        return "处理服务缺少 Node.js，未生成新版本。", 503
    if kind == MissingResource.__name__:
        return "缺少模型引用的文件，请将模型、数据和贴图按相对目录打成 ZIP 后再导入。", 422
    if kind == MissingProbe.__name__:
        return "视频处理服务缺少 ffprobe，未生成新版本。", 503
    if kind == BadInput.__name__:
        return f"{noun} 转换失败，未生成新版本。", 422
    if kind == Expired.__name__:
        return f"{noun} 处理超时，未生成新版本。", 504
    if kind == PermissionLost.__name__:
        return "项目编辑权限已变更，未发布模型。", 403
    return "模型处理任务失败。", 500


def expired(result):
    # A killed db_worker cannot write a FAILED result. Use the same upper
    # bound for a claimed conversion and for its permission to publish.
    return result.started_at and (timezone.now() - result.started_at).total_seconds() >= WORKER_TIMEOUT


def state(job):
    data = {"id": job.id, "name": job.name, "created": job.created, "asset": job.asset_id}
    if job.cancelled:
        return {**data, "state": "cancelled"}
    if job.published_id:
        return {**data, "state": "published", "version": job.published_id}
    try:
        result = convert.get_result(str(job.task_id))
    except TaskResultDoesNotExist:
        return {**data, "state": "failed", "error": "未找到模型处理任务。", "status": 404}
    if result.status == TaskResultStatus.FAILED:
        error, code = failure(result.errors[-1].exception_class_path.split(".")[-1], job.name)
        return {**data, "state": "failed", "error": error, "status": code}
    if result.status == TaskResultStatus.RUNNING and expired(result):
        error, code = failure(Expired.__name__, job.name)
        return {**data, "state": "failed", "error": error, "status": code}
    # A job snapshot can predate completion by one request. Only a published
    # version, never just a worker return code, makes the resource available.
    return {**data, "state": "queued" if result.status == TaskResultStatus.READY else "running"}
