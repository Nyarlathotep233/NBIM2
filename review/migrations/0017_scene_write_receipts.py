from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("review", "0016_conversion_model_source")]
    operations = [
        migrations.AddField("scene", "creation_request", models.UUIDField(null=True, editable=False)),
        migrations.AddField("scene", "update_request", models.UUIDField(null=True, editable=False)),
        migrations.AddConstraint("scene", models.UniqueConstraint(
            fields=["creation_request"], condition=models.Q(creation_request__isnull=False), name="unique_scene_creation")),
    ]
