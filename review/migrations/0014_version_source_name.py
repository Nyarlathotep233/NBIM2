from django.db import migrations, models


def published_names(apps, schema_editor):
    db = schema_editor.connection.alias
    uploads = apps.get_model("review", "Conversion").objects.using(db)
    versions = apps.get_model("review", "Version").objects.using(db)
    # Only the explicit published version is evidence. Asset names are editable.
    names = uploads.filter(published_id=models.OuterRef("pk")).values("name")
    versions.update(source_name=models.Subquery(names))


class Migration(migrations.Migration):
    dependencies = [("review", "0013_access_records")]
    operations = [
        migrations.AddField("version", "source_name", models.CharField(max_length=255, null=True)),
        migrations.RunPython(published_names, migrations.RunPython.noop),
    ]
