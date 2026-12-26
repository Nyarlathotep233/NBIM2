"""Publish an offline anonymous trial store. Never run against a team store."""
from pathlib import Path

from django.conf import settings
from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django_tasks_db.models import DBTaskResult

from review.model_library import create_project
from review.models import (Account, Asset, DisplayTemplate, MapService, MaterialPreset, MediaSource,
                           Membership, ModelPhase, Project, Scene, Tenant, Version)
from review.policy import PUBLIC_AUTHOR
from .lab_backup import parts


class Command(BaseCommand):
    help = "停止服务、备份后，将此试用库全部场景与模型发布到公共体验广场。"

    @transaction.atomic
    def handle(self, **options):
        if (settings.MANAGED or Account.objects.exists() or Project.objects.filter(company__isnull=False).exists()
                or User.objects.filter(is_superuser=True).exists()):
            raise CommandError("不允许发布团队库。")
        if User.objects.filter(username=PUBLIC_AUTHOR).exists():
            raise CommandError("公共体验广场已存在。")
        if DBTaskResult.objects.exclude(status__in=["SUCCESSFUL", "FAILED"]).exists():
            raise CommandError("请等待转换任务结束。")
        if ModelPhase.objects.filter(is_default=False).exists():
            raise CommandError("存在自定义阶段，需另行确认阶段合并关系。")

        author = User.objects.create_user(username=PUBLIC_AUTHOR)
        project = create_project(tenant=Tenant.objects.create(), name="公共体验广场")
        Membership.objects.create(user=author, project=project, edit=True)
        default = ModelPhase.objects.get(project=project, is_default=True)

        # Preserve every asset/version identity. Immutable files stay available
        # under their old paths for rollback, with no extra copy of the geometry.
        root = Path(settings.MEDIA_ROOT).resolve()
        for v in Version.objects.select_related("asset").iterator():
            folder = root / str(project.pk) / str(v.pk)
            folder.mkdir(parents=True)
            for field, relative in parts(v, v.asset.project_id):
                source = Path(field.path).resolve(strict=True)
                if not source.is_relative_to(root):
                    raise CommandError("版本文件不属于试用资源目录。")
                target = root / str(project.pk) / relative
                if not target.exists():
                    target.hardlink_to(source)
                field.name = target.relative_to(root).as_posix()
            v.save(update_fields=["original", "mesh", "metadata"])
        Asset.objects.filter(phase__isnull=False).update(phase=default)
        Asset.objects.update(project=project)

        # Map registrations are unique by protocol and endpoint, not by label.
        maps, service_ids = {}, {}
        for service in list(MapService.objects.order_by("pk")):
            canonical = maps.setdefault((service.protocol, service.endpoint), service.pk)
            if service.pk == canonical:
                service.project = project
                service.save(update_fields=["project"])
            service_ids[str(service.pk)] = str(canonical)
        for scene in Scene.objects.all().iterator():
            changed = False
            for layer in scene.document.get("spatial", {}).get("maps", []):
                key = layer["service"]
                if service_ids[key] != key:
                    layer["service"] = service_ids[key]
                    changed = True
            if changed:
                scene.save(update_fields=["document"])
        for model in (Scene, DisplayTemplate, MaterialPreset, MediaSource):
            model.objects.update(project=project)
        self.stdout.write(f"广场 {project.pk} · {Scene.objects.count()} 场景 · {Version.objects.count()} 版本")
