from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("review", "0015_conversion_tiles_service")]
    operations = [
        migrations.AddField("conversion", "model_source_id", models.UUIDField(null=True)),
    ]
