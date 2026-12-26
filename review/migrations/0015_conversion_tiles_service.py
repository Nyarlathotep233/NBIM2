from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("review", "0014_version_source_name")]
    operations = [
        migrations.AddField("conversion", "tiles_service_id", models.UUIDField(null=True)),
    ]
