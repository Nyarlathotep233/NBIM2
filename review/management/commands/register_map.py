from django.core.management.base import BaseCommand, CommandError
from uuid import UUID

from review.maps import VECTOR_FORMATS, endpoint, tile_entry
from review.models import MapService, Project


class Command(BaseCommand):
    help = "Register a trusted map, terrain or vector service for one project."

    def add_arguments(self, parser):
        parser.add_argument("project", type=UUID)
        parser.add_argument("protocol", choices=["WMS", "WMTS", "TMS", "TERRAIN", "3DTILES", *VECTOR_FORMATS])
        parser.add_argument("url")
        parser.add_argument("name")

    def handle(self, project, protocol, url, name, **options):
        try:
            if protocol == "3DTILES":
                tile_entry(url)
            else:
                endpoint(url)
        except ValueError as e:
            raise CommandError(str(e)) from e
        if not Project.objects.filter(id=project).exists():
            raise CommandError("项目不存在。")
        service, _ = MapService.objects.get_or_create(
            project_id=project, protocol=protocol, endpoint=url, defaults={"name": name})
        self.stdout.write(str(service.id))
