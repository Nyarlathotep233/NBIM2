"""Local authoring snapshots, not a way to transfer team accounts or permissions."""
from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from uuid import UUID
from zipfile import ZIP_DEFLATED, ZipFile
import json
import re

from django.conf import settings
from django.core import serializers
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from review.maps import endpoint
from review.models import (Asset, DisplayTemplate, MapService, MaterialPreset, ModelPhase,
                           Project, Scene, Version)


CONTENT = (ModelPhase, Asset, Version, Scene, DisplayTemplate, MaterialPreset, MapService)


def records(project):
    for model in CONTENT:
        scope = {"asset__project": project} if model is Version else {"project": project}
        yield from model.objects.filter(**scope).order_by("pk").iterator()


def check_service(item):
    if isinstance(item, MapService):
        if endpoint(item.endpoint).hostname not in ("127.0.0.1", "localhost", "::1"):
            raise CommandError("仅支持无凭据、无查询串的本机地图服务登记。")


def parts(version, project_id):
    prefix = f"{project_id}/{version.pk}/"
    for field in (version.original, version.mesh, version.metadata):
        name = field.name.removeprefix(prefix)
        if not re.fullmatch(r"[a-z]+\.[a-z0-9]+", name) or field.name != prefix + name:
            raise CommandError("版本文件路径不属于该项目。")
        yield field, f"{version.pk}/{name}"


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def save(project, path):
    with transaction.atomic():
        items = list(records(project))
    files, stored = {}, set()
    root = (Path(settings.MEDIA_ROOT) / str(project.pk)).resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "x", compression=ZIP_DEFLATED, compresslevel=3) as archive:
        for item in items:
            check_service(item)
            if isinstance(item, Scene):
                item.creation_request = item.update_request = None
            if not isinstance(item, Version):
                continue
            for field, relative in parts(item, project.pk):
                if relative in files:
                    continue
                source = Path(field.path).resolve(strict=True)
                if not source.is_relative_to(root):
                    raise CommandError("版本文件位于项目目录外。")
                key = files[relative] = digest(source)
                if key not in stored:
                    archive.write(source, "data/" + key)
                    stored.add(key)
        archive.writestr("objects.json", serializers.serialize("json", items))
        archive.writestr("index.json", json.dumps({"project": str(project.pk), "files": files}))
    return len(items), len(files), len(stored)


def restore(project, path):
    # The user creates a *new* empty trial through the normal UI. Keep its
    # membership, session and default phase. No account data comes from the ZIP.
    if settings.LAB == settings.BASE_DIR / ".lab" or Project.objects.count() != 1:
        raise CommandError("恢复仅限全新独立数据根中的唯一空白试用项目。")
    current = list(records(project))
    if len(current) != 1 or not isinstance(current[0], ModelPhase) or not current[0].is_default:
        raise CommandError("目标试用项目已有内容，未写入。")
    folder = Path(settings.MEDIA_ROOT) / str(project.pk)
    if folder.exists():
        raise CommandError("目标项目已有文件目录，未写入。")
    with ZipFile(path) as archive, TemporaryDirectory(dir=settings.LAB) as staging:
        index = json.loads(archive.read("index.json"))
        original = UUID(index["project"])
        files = index["files"]
        fixtures = list(serializers.deserialize("json", archive.read("objects.json")))
        defaults = [f.object for f in fixtures if isinstance(f.object, ModelPhase) and f.object.is_default]
        if len(defaults) != 1:
            raise CommandError("缺少唯一的默认阶段。")
        restored = set()
        for fixture in fixtures:
            item = fixture.object
            if type(item) not in CONTENT or getattr(item, "project_id", original) != original:
                raise CommandError("备份包含非项目数据。")
            check_service(item)
            if isinstance(item, Version):
                for field, relative in parts(item, original):
                    field.name = f"{project.pk}/{relative}"
                    if relative in restored:
                        continue
                    dest = Path(staging) / relative
                    dest.parent.mkdir(exist_ok=True)
                    key = files[relative]
                    with archive.open("data/" + key) as source, dest.open("xb") as target:
                        copyfileobj(source, target)
                    if digest(dest) != key:
                        raise CommandError("文件摘要不匹配，未恢复。")
                    restored.add(relative)
            else:
                item.project_id = project.pk
                if isinstance(item, ModelPhase) and item.parent_id == defaults[0].pk:
                    item.parent_id = current[0].pk
                if isinstance(item, Asset) and item.phase_id == defaults[0].pk:
                    item.phase_id = current[0].pk
        if restored != files.keys():
            raise CommandError("文件清单与版本引用不一致。")
        with transaction.atomic():
            for fixture in fixtures:
                if fixture.object is not defaults[0]:
                    fixture.save(force_insert=True)
            connection.check_constraints()
            folder.parent.mkdir(exist_ok=True)
            Path(staging).rename(folder)
        return len(fixtures), len(restored), len(set(files.values()))


class Command(BaseCommand):
    help = "Snapshot one local trial. Restore only into a new empty trial, with its web and worker offline."

    def add_arguments(self, parser):
        parser.add_argument("action", choices=["save", "restore"])
        parser.add_argument("project", type=UUID)
        parser.add_argument("archive", type=Path)

    def handle(self, action, project, archive, **options):
        if settings.MANAGED:
            raise CommandError("此命令不适用于团队数据。")
        trial = Project.objects.filter(pk=project, company=None, tenant__name=None).first()
        if trial is None:
            raise CommandError("找不到该试用项目。")
        run = save if action == "save" else restore
        try:
            objects, files, unique = run(trial, archive)
        except FileExistsError as exc:
            raise CommandError("文件或目录已存在，未覆盖。") from exc
        self.stdout.write(f"{action}: {objects} records, {files} files, {unique} unique; SHA-256 {digest(archive)}")
