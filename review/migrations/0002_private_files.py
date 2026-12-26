"""Preserve trial UUIDs, references, timestamps and all file bytes on a copy of the original DB."""
from hashlib import sha256
from uuid import uuid4

from django.core.files.base import ContentFile
from django.db import migrations, models

FILES = [("source", "original", "source.ifc"), ("geometry", "mesh", "geometry.glb"),
         ("object_index", "metadata", "objects.json")]


def transfer(apps, schema_editor, reverse=False):
    db = schema_editor.connection.alias
    Inline = apps.get_model("review", "InlineVersion")
    Files = apps.get_model("review", "Version")
    src, dest = (Files, Inline) if reverse else (Inline, Files)
    for old in src.objects.using(db).select_related("asset").iterator(chunk_size=1):
        new = dest(id=old.id, asset_id=old.asset_id, stats=old.stats)
        for inline, field, name in FILES:
            if reverse:
                with getattr(old, field).open("rb") as f:
                    setattr(new, inline, f.read())
                continue
            data = bytes(getattr(old, inline))
            entry = getattr(new, field)
            path = f"{old.asset.project_id}/{old.id}/{name}"
            if not entry.storage.exists(path):
                entry.save(path, ContentFile(data), save=False)
            else:
                entry.name = path
            with entry.open("rb") as f:
                if sha256(f.read()).digest() != sha256(data).digest():
                    raise ValueError("Private asset migration checksum failed")
        new.save(force_insert=True, using=db)
        dest.objects.using(db).filter(pk=old.id).update(created=old.created)


def restore(apps, schema_editor):
    transfer(apps, schema_editor, reverse=True)


class Migration(migrations.Migration):
    dependencies = [("review", "0001_initial")]
    operations = [
        migrations.RenameModel("Version", "InlineVersion"),
        migrations.CreateModel(
            name="Version",
            fields=[
                ("id", models.UUIDField(default=uuid4, editable=False, primary_key=True, serialize=False)),
                ("original", models.FileField(max_length=160, upload_to="")),
                ("mesh", models.FileField(max_length=160, upload_to="")),
                ("metadata", models.FileField(max_length=160, upload_to="")),
                ("stats", models.JSONField()),
                ("created", models.DateTimeField(auto_now_add=True)),
                ("asset", models.ForeignKey(on_delete=models.PROTECT, to="review.asset")),
            ],
        ),
        migrations.RunPython(transfer, restore),
        migrations.DeleteModel("InlineVersion"),
    ]
