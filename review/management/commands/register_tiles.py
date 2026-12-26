"""Local operator publishes an offline processor.tileset output to one project."""
from hashlib import sha256
import json
from pathlib import Path
from shutil import copyfile
from uuid import UUID, uuid4

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from processor.tileset import read_tile
from review.ingest import prepare, publish
from review.models import Project


class Command(BaseCommand):
    help = "Register a trusted, locally processed ECEF 3D Tiles folder in one project"

    def add_arguments(self, parser):
        parser.add_argument("project", type=UUID)
        parser.add_argument("folder", type=Path)
        parser.add_argument("--name", required=True)

    def handle(self, project, folder, name, **options):
        folder = folder.resolve(strict=True)
        if not Project.objects.filter(id=project).exists():
            raise CommandError("Unknown target project")
        stats = json.loads((folder / "stats.json").read_bytes())
        meta = json.loads((folder / "tiles.json").read_bytes())
        archive = folder / "content.3dtiles"
        if stats["kind"] != "tiles" or archive.stat().st_size != stats["geometryBytes"]:
            raise CommandError("Incomplete offline package")
        entry = read_tile(archive, "tileset.json")
        if not entry or sha256(entry).hexdigest() != meta["sourceSHA256"]:
            raise CommandError("Expected an offline root JSON publication, not an uploaded ZIP")
        version = uuid4()
        dest = prepare(project, version)
        copyfile(archive, dest / archive.name)
        copyfile(folder / "tiles.json", dest / "tiles.json")
        (dest / "source.json").write_bytes(entry)
        with transaction.atomic():
            publish(project, version, name, stats, kind="tiles", original="source.json")
        self.stdout.write(str(version))
