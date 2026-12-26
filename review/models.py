from uuid import uuid4

from django.conf import settings
from django.db import models


class Tenant(models.Model):
    name = models.CharField("租户名称", max_length=255, unique=True, null=True)
    remark = models.CharField("账套号", max_length=255, blank=True, unique=True, null=True)
    active = models.BooleanField("启用", default=True)
    generation = models.PositiveIntegerField(default=1)
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)


class Account(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, primary_key=True, on_delete=models.PROTECT)
    tenant = models.ForeignKey(Tenant, on_delete=models.PROTECT)
    username = models.CharField("账号", max_length=150)
    nickname = models.CharField("昵称", max_length=150, blank=True)
    mobile = models.CharField("手机号", max_length=64, blank=True)
    remark = models.TextField("备注", blank=True)
    is_admin = models.BooleanField("租户管理员", default=False)
    generation = models.PositiveIntegerField(default=1)

    class Meta:
        unique_together = [("tenant", "username")]

    def __str__(self):
        return self.username if not self.nickname else f"{self.nickname} · {self.username}"


class LoginRecord(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created = models.DateTimeField(auto_now_add=True)


class AccessRecord(models.Model):
    """Tenant-scoped snapshots. Never serialize a user, form or credential here."""
    tenant = models.ForeignKey(Tenant, on_delete=models.PROTECT)
    created = models.DateTimeField(auto_now_add=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.PROTECT)
    actor_name = models.CharField(max_length=150)
    subject = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.PROTECT, null=True)
    subject_name = models.CharField(max_length=255)
    project_id = models.UUIDField(null=True)
    project_name = models.CharField(max_length=255, blank=True)
    action = models.CharField(max_length=32)
    before = models.CharField(max_length=32, blank=True)
    after = models.CharField(max_length=32, blank=True)

    class Meta:
        indexes = [models.Index(fields=["tenant", "-created", "-id"], name="tenant_access_timeline")]


class Company(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    tenant = models.ForeignKey(Tenant, on_delete=models.PROTECT)
    name = models.CharField("企业名称", max_length=255)
    address = models.CharField("地址", max_length=512, blank=True)
    industry = models.PositiveSmallIntegerField("行业", choices=[(0, "建筑"), (1, "水电")], null=True, blank=True)
    scale = models.CharField("规模", max_length=255, blank=True)
    remark = models.TextField("备注", blank=True)

    def __str__(self):
        return self.name


class Project(models.Model):
    company = models.ForeignKey(Company, verbose_name="所属企业", on_delete=models.PROTECT, null=True)
    name = models.CharField("项目名称", max_length=255, null=True)
    address = models.CharField("地址", max_length=512, blank=True)
    type = models.PositiveSmallIntegerField("项目类型", choices=[(1, "类型1"), (2, "类型2")], null=True)
    status = models.PositiveSmallIntegerField("项目状态", choices=[(0, "进行中"), (1, "已完成")], default=0)
    remark = models.TextField("备注", blank=True)
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    tenant = models.ForeignKey(Tenant, on_delete=models.PROTECT)


class Membership(models.Model):
    project = models.ForeignKey(Project, on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    edit = models.BooleanField(default=False)

    @classmethod
    def current(cls):
        members = cls.objects.filter(user__is_active=True)
        if settings.MANAGED:
            members = members.filter(user__account__tenant_id=models.F("project__tenant_id"),
                                     project__company__tenant_id=models.F("project__tenant_id"),
                                     project__tenant__active=True)
        return members

    class Meta:
        unique_together = [("project", "user")]


class MapService(models.Model):
    """Read-only endpoints provisioned by the operator, never from scene JSON."""
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    name = models.CharField(max_length=255)
    protocol = models.CharField(max_length=12)
    endpoint = models.URLField(max_length=1024)

    class Meta:
        unique_together = [("project", "protocol", "endpoint")]


class MediaSource(models.Model):
    """One exact, credential-free file approved by the operator for this project."""
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    endpoint = models.URLField(max_length=1024)

    class Meta:
        unique_together = [("project", "endpoint")]


class ModelPhase(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    parent = models.ForeignKey("self", null=True, on_delete=models.PROTECT)
    name = models.CharField(max_length=255)
    is_default = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["project", "name"], name="unique_phase_name"),
            models.UniqueConstraint(fields=["project"], condition=models.Q(is_default=True),
                                    name="unique_default_phase"),
        ]


class Asset(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    name = models.CharField(max_length=255)
    kind = models.CharField(max_length=16, default="ifc")
    phase = models.ForeignKey(ModelPhase, null=True, on_delete=models.PROTECT)
    archived = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)


class Version(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    asset = models.ForeignKey(Asset, on_delete=models.PROTECT)
    source_name = models.CharField(max_length=255, null=True)
    original = models.FileField(max_length=160)
    mesh = models.FileField(max_length=160)
    metadata = models.FileField(max_length=160)
    stats = models.JSONField()
    created = models.DateTimeField(auto_now_add=True)


class Conversion(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    submitted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    asset = models.ForeignKey(Asset, null=True, on_delete=models.PROTECT)
    # A conversion can outlive its target phase. Resolve again at publication,
    # never move the model into a different phase if the target disappeared.
    requested_phase = models.UUIDField(null=True)
    # Resolve the approved endpoint in the same project at processing time.
    tiles_service_id = models.UUIDField(null=True)
    model_source_id = models.UUIDField(null=True)
    name = models.CharField(max_length=255)
    created = models.DateTimeField(auto_now_add=True)
    task_id = models.UUIDField(null=True)
    cancelled = models.BooleanField(default=False)
    published = models.OneToOneField(Version, null=True, on_delete=models.PROTECT)


class Scene(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    document = models.JSONField()
    revision = models.PositiveIntegerField(default=1)
    updated = models.DateTimeField(auto_now=True)
    removed = models.DateTimeField(null=True)
    # Retry identities only. Never part of a scene document or an access grant.
    creation_request = models.UUIDField(null=True, editable=False)
    update_request = models.UUIDField(null=True, editable=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["creation_request"], condition=models.Q(creation_request__isnull=False),
                                    name="unique_scene_creation"),
        ]


class DisplayTemplate(models.Model):
    """A reusable project design, detached from scene and selection identities."""
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    key = models.UUIDField()
    kind = models.CharField(max_length=12)
    name = models.TextField()
    design = models.JSONField()

    class Meta:
        unique_together = [("project", "key")]


class MaterialPreset(models.Model):
    """A project swatch, copied into a scene on application, never linked live."""
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    key = models.UUIDField()
    name = models.TextField()
    edit = models.JSONField()

    class Meta:
        unique_together = [("project", "key")]


class RecoveryPoint(models.Model):
    """Opt-in private edit snapshots, not published scene revisions."""
    project = models.ForeignKey(Project, on_delete=models.PROTECT)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    key = models.UUIDField()
    label = models.TextField()
    document = models.JSONField()
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("project", "owner", "key")]
        indexes = [models.Index(fields=["project", "owner", "id"], name="nbim_recovery_list")]
